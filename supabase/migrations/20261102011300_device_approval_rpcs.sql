-- Device approval, commit-then-reveal: the requesting device posts only a
-- hash commitment, the approver answers with a fresh nonce, and the requester
-- reveals the ephemeral key and its nonce only afterwards, so the server never
-- holds enough state to grind a commitment for a chosen safety code. Requests
-- expire in ten minutes, the sealed bundle is delivered exactly once through
-- consume, and every step stays inside the caller's own request rows.

CREATE FUNCTION public.create_device_approval_request(p_device_label text, p_commitment bytea)
RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_label text;
  v_request_id uuid;
  v_expires_at timestamptz;
BEGIN
  v_actor := public.current_user_id();

  v_label := btrim(p_device_label);
  IF v_label IS NULL OR length(v_label) < 1 OR length(v_label) > 60
     OR p_commitment IS NULL OR octet_length(p_commitment) <> 32 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  IF NOT public.increment_rate_limit('device_approval.create', v_actor::text, 10, 3600) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'device_approval_rate_limited';
  END IF;

  DELETE FROM public.device_approval_requests
  WHERE user_id = v_actor AND expires_at <= now();

  INSERT INTO public.device_approval_requests
    (user_id, device_label, commitment, expires_at)
  VALUES
    (v_actor, v_label, p_commitment, now() + interval '10 minutes')
  RETURNING id, expires_at INTO v_request_id, v_expires_at;

  PERFORM public.broadcast_user_event(
    v_actor,
    'device_approval',
    jsonb_build_object('request_id', v_request_id)
  );

  RETURN jsonb_build_object('requestId', v_request_id, 'expiresAt', v_expires_at);
END;
$$;

REVOKE ALL ON FUNCTION public.create_device_approval_request(text, bytea)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_device_approval_request(text, bytea)
  TO authenticated;

CREATE FUNCTION public.list_device_approval_requests() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  RETURN (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'deviceLabel', r.device_label,
          'commitment', '\x' || encode(r.commitment, 'hex'),
          'approverNonce',
            CASE WHEN r.approver_nonce IS NULL
              THEN NULL ELSE '\x' || encode(r.approver_nonce, 'hex') END,
          'ephemeralPublicKey',
            CASE WHEN r.ephemeral_public_key IS NULL
              THEN NULL ELSE '\x' || encode(r.ephemeral_public_key, 'hex') END,
          'requesterNonce',
            CASE WHEN r.requester_nonce IS NULL
              THEN NULL ELSE '\x' || encode(r.requester_nonce, 'hex') END,
          'createdAt', r.created_at,
          'expiresAt', r.expires_at
        ) ORDER BY r.created_at, r.id
      ),
      '[]'::jsonb
    )
    FROM public.device_approval_requests r
    WHERE r.user_id = v_actor
      AND r.sealed_bundle IS NULL
      AND r.consumed_at IS NULL
      AND r.expires_at > now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.list_device_approval_requests()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_device_approval_requests() TO authenticated;

CREATE FUNCTION public.respond_device_approval(p_request_id uuid, p_approver_nonce bytea)
RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_request public.device_approval_requests%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL
     OR p_approver_nonce IS NULL
     OR octet_length(p_approver_nonce) <> 32 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.device_approval_requests
  SET approver_nonce = p_approver_nonce
  WHERE id = p_request_id
    AND user_id = v_actor
    AND approver_nonce IS NULL
    AND consumed_at IS NULL
    AND expires_at > now();

  IF NOT FOUND THEN
    SELECT * INTO v_request
    FROM public.device_approval_requests r
    WHERE r.id = p_request_id AND r.user_id = v_actor;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
    ELSIF v_request.consumed_at IS NOT NULL OR v_request.expires_at <= now() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    ELSIF v_request.approver_nonce IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    END IF;
  END IF;

  PERFORM public.broadcast_user_event(
    v_actor,
    'device_approval',
    jsonb_build_object('request_id', p_request_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.respond_device_approval(uuid, bytea)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.respond_device_approval(uuid, bytea)
  TO authenticated;

CREATE FUNCTION public.get_device_approval(p_request_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_request public.device_approval_requests%ROWTYPE;
  v_status text;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_request
  FROM public.device_approval_requests r
  WHERE r.id = p_request_id AND r.user_id = v_actor;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
  END IF;

  IF v_request.consumed_at IS NOT NULL THEN
    v_status := 'consumed';
  ELSIF v_request.expires_at <= now() THEN
    v_status := 'expired';
  ELSIF v_request.sealed_bundle IS NOT NULL THEN
    v_status := 'approved';
  ELSIF v_request.ephemeral_public_key IS NOT NULL THEN
    v_status := 'awaiting_bundle';
  ELSIF v_request.approver_nonce IS NOT NULL THEN
    v_status := 'awaiting_reveal';
  ELSE
    v_status := 'awaiting_approver';
  END IF;

  RETURN jsonb_build_object(
    'status', v_status,
    'approverNonce',
      CASE WHEN v_request.approver_nonce IS NULL
        THEN NULL ELSE '\x' || encode(v_request.approver_nonce, 'hex') END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_device_approval(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_device_approval(uuid) TO authenticated;

CREATE FUNCTION public.reveal_device_approval(
  p_request_id uuid,
  p_ephemeral_public_key bytea,
  p_requester_nonce bytea
)
RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_request public.device_approval_requests%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL
     OR p_ephemeral_public_key IS NULL OR octet_length(p_ephemeral_public_key) <> 32
     OR p_requester_nonce IS NULL OR octet_length(p_requester_nonce) <> 32 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.device_approval_requests
  SET ephemeral_public_key = p_ephemeral_public_key,
      requester_nonce = p_requester_nonce
  WHERE id = p_request_id
    AND user_id = v_actor
    AND approver_nonce IS NOT NULL
    AND ephemeral_public_key IS NULL
    AND consumed_at IS NULL
    AND expires_at > now();

  IF NOT FOUND THEN
    SELECT * INTO v_request
    FROM public.device_approval_requests r
    WHERE r.id = p_request_id AND r.user_id = v_actor;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
    ELSIF v_request.consumed_at IS NOT NULL OR v_request.expires_at <= now() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    ELSIF v_request.approver_nonce IS NULL OR v_request.ephemeral_public_key IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    END IF;
  END IF;

  PERFORM public.broadcast_user_event(
    v_actor,
    'device_approval',
    jsonb_build_object('request_id', p_request_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reveal_device_approval(uuid, bytea, bytea)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reveal_device_approval(uuid, bytea, bytea)
  TO authenticated;

CREATE FUNCTION public.fulfill_device_approval(p_request_id uuid, p_sealed_bundle bytea)
RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_request public.device_approval_requests%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL
     OR p_sealed_bundle IS NULL
     OR octet_length(p_sealed_bundle) < 1
     OR octet_length(p_sealed_bundle) > 1024 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.device_approval_requests
  SET approved_at = now(), sealed_bundle = p_sealed_bundle
  WHERE id = p_request_id
    AND user_id = v_actor
    AND ephemeral_public_key IS NOT NULL
    AND sealed_bundle IS NULL
    AND consumed_at IS NULL
    AND expires_at > now();

  IF NOT FOUND THEN
    SELECT * INTO v_request
    FROM public.device_approval_requests r
    WHERE r.id = p_request_id AND r.user_id = v_actor;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
    ELSIF v_request.consumed_at IS NOT NULL OR v_request.expires_at <= now() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    ELSIF v_request.ephemeral_public_key IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    END IF;
  END IF;

  PERFORM public.broadcast_user_event(
    v_actor,
    'device_approval',
    jsonb_build_object('request_id', p_request_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fulfill_device_approval(uuid, bytea)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfill_device_approval(uuid, bytea) TO authenticated;

CREATE FUNCTION public.consume_device_approval(p_request_id uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_bundle bytea;
  v_request record;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  WITH picked AS (
    SELECT r.id, r.sealed_bundle
    FROM public.device_approval_requests r
    WHERE r.id = p_request_id
      AND r.user_id = v_actor
      AND r.approved_at IS NOT NULL
      AND r.consumed_at IS NULL
      AND r.expires_at > now()
    FOR UPDATE
  ), consumed AS (
    UPDATE public.device_approval_requests d
    SET consumed_at = now(), sealed_bundle = NULL
    FROM picked
    WHERE d.id = picked.id
    RETURNING picked.sealed_bundle AS bundle
  )
  SELECT bundle FROM consumed INTO v_bundle;

  IF v_bundle IS NOT NULL THEN
    PERFORM public.broadcast_user_event(
      v_actor,
      'device_approval',
      jsonb_build_object('request_id', p_request_id)
    );

    RETURN jsonb_build_object(
      'status', 'approved',
      'sealedBundle', '\x' || encode(v_bundle, 'hex')
    );
  END IF;

  UPDATE public.device_approval_requests
  SET sealed_bundle = NULL
  WHERE id = p_request_id
    AND user_id = v_actor
    AND approved_at IS NOT NULL
    AND consumed_at IS NULL
    AND expires_at <= now()
    AND sealed_bundle IS NOT NULL;

  SELECT approved_at, consumed_at, expires_at INTO v_request
  FROM public.device_approval_requests
  WHERE id = p_request_id AND user_id = v_actor;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
  END IF;

  IF v_request.consumed_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'consumed', 'sealedBundle', NULL);
  END IF;

  IF v_request.expires_at <= now() THEN
    RETURN jsonb_build_object('status', 'expired', 'sealedBundle', NULL);
  END IF;

  IF v_request.approved_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'approved', 'sealedBundle', NULL);
  END IF;

  RETURN jsonb_build_object('status', 'pending', 'sealedBundle', NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.consume_device_approval(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_device_approval(uuid) TO authenticated;
