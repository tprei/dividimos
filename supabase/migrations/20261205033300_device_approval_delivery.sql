SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.get_device_approval(p_request_id uuid) RETURNS jsonb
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
  ELSIF v_request.cancelled_at IS NOT NULL THEN
    v_status := 'cancelled';
  ELSIF v_request.declined_at IS NOT NULL THEN
    v_status := 'declined';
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

CREATE OR REPLACE FUNCTION public.reveal_device_approval(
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
    AND cancelled_at IS NULL
    AND declined_at IS NULL
    AND expires_at > now();

  IF NOT FOUND THEN
    SELECT * INTO v_request
    FROM public.device_approval_requests r
    WHERE r.id = p_request_id AND r.user_id = v_actor;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
    ELSIF v_request.consumed_at IS NOT NULL
       OR v_request.cancelled_at IS NOT NULL
       OR v_request.declined_at IS NOT NULL
       OR v_request.expires_at <= now() THEN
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

CREATE OR REPLACE FUNCTION public.consume_device_approval(p_request_id uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_bundle bytea;
  v_request public.device_approval_requests%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.device_approval_requests
  SET consumed_at = now()
  WHERE id = p_request_id
    AND user_id = v_actor
    AND approved_at IS NOT NULL
    AND sealed_bundle IS NOT NULL
    AND consumed_at IS NULL
    AND cancelled_at IS NULL
    AND declined_at IS NULL
    AND expires_at > now()
  RETURNING sealed_bundle INTO v_bundle;

  IF FOUND THEN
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

  SELECT * INTO v_request
  FROM public.device_approval_requests r
  WHERE r.id = p_request_id AND r.user_id = v_actor;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
  END IF;

  IF v_request.consumed_at IS NOT NULL THEN
    IF v_request.sealed_bundle IS NOT NULL AND v_request.expires_at > now() THEN
      RETURN jsonb_build_object(
        'status', 'approved',
        'sealedBundle', '\x' || encode(v_request.sealed_bundle, 'hex')
      );
    END IF;

    UPDATE public.device_approval_requests
    SET sealed_bundle = NULL
    WHERE id = p_request_id AND sealed_bundle IS NOT NULL;

    RETURN jsonb_build_object('status', 'consumed', 'sealedBundle', NULL);
  END IF;

  IF v_request.cancelled_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'cancelled', 'sealedBundle', NULL);
  END IF;

  IF v_request.declined_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'declined', 'sealedBundle', NULL);
  END IF;

  IF v_request.expires_at <= now() THEN
    UPDATE public.device_approval_requests
    SET sealed_bundle = NULL
    WHERE id = p_request_id AND sealed_bundle IS NOT NULL;

    RETURN jsonb_build_object('status', 'expired', 'sealedBundle', NULL);
  END IF;

  RETURN jsonb_build_object('status', 'pending', 'sealedBundle', NULL);
END;
$$;

CREATE FUNCTION public.fulfill_device_approval(p_request_id uuid, p_sealed_bundle bytea, p_account_generation integer)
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
     OR octet_length(p_sealed_bundle) > 1024
     OR p_account_generation IS NULL OR p_account_generation < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  -- Account-key writers take this lock before superseding a generation, so the
  -- active check below holds until this transaction commits.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM 1 FROM public.users u WHERE u.id = v_actor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.device_approval_requests r
    WHERE r.id = p_request_id AND r.user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor
      AND ak.generation = p_account_generation
      AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  UPDATE public.device_approval_requests
  SET approved_at = now(), sealed_bundle = p_sealed_bundle
  WHERE id = p_request_id
    AND user_id = v_actor
    AND ephemeral_public_key IS NOT NULL
    AND sealed_bundle IS NULL
    AND consumed_at IS NULL
    AND cancelled_at IS NULL
    AND declined_at IS NULL
    AND expires_at > now();

  IF NOT FOUND THEN
    SELECT * INTO v_request
    FROM public.device_approval_requests r
    WHERE r.id = p_request_id AND r.user_id = v_actor;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
    ELSIF v_request.consumed_at IS NOT NULL
       OR v_request.cancelled_at IS NOT NULL
       OR v_request.declined_at IS NOT NULL
       OR v_request.expires_at <= now() THEN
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

REVOKE ALL ON FUNCTION public.get_device_approval(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_device_approval(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.reveal_device_approval(uuid, bytea, bytea)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reveal_device_approval(uuid, bytea, bytea)
  TO authenticated;

REVOKE ALL ON FUNCTION public.consume_device_approval(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.consume_device_approval(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.get_device_approval(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_device_approval(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.reveal_device_approval(uuid, bytea, bytea)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reveal_device_approval(uuid, bytea, bytea)
  TO authenticated;

REVOKE ALL ON FUNCTION public.consume_device_approval(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.consume_device_approval(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.fulfill_device_approval(uuid, bytea, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.fulfill_device_approval(uuid, bytea, integer) TO authenticated;
