SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.current_user_id() RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_session_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(v_user_id::text, 27110200));
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_user_id AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'account_deleted';
  END IF;
  BEGIN
    v_session_id := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  EXCEPTION
    WHEN invalid_text_representation THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'session_revoked';
  END;
  IF v_session_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = v_session_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'session_revoked';
  END IF;
  RETURN v_user_id;
END;
$$;

CREATE FUNCTION public.assert_live_device_session(p_user_id uuid) RETURNS void
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_session_id uuid;
BEGIN
  v_session_id := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;

  IF v_session_id IS NOT NULL AND (
    NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = v_session_id)
    OR EXISTS (
      SELECT 1 FROM public.account_devices d
      WHERE d.user_id = p_user_id AND d.session_id = v_session_id
        AND d.revoked_at IS NOT NULL
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'session_revoked';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_account_keys(
  p_identity_public_key bytea,
  p_encryption_public_key bytea,
  p_endorsement bytea DEFAULT NULL,
  p_device_label text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_label text;
  v_generation integer;
  v_device_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_identity_public_key IS NULL OR octet_length(p_identity_public_key) <> 32
     OR p_encryption_public_key IS NULL OR octet_length(p_encryption_public_key) <> 32
     OR (p_endorsement IS NOT NULL AND octet_length(p_endorsement) <> 64) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_label := btrim(p_device_label);
  IF v_label IS NULL OR length(v_label) < 1 OR length(v_label) > 60 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM public.assert_live_device_session(v_actor);

  IF NOT public.increment_rate_limit('account_keys.register', v_actor::text, 10, 86400) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'keys_rate_limited';
  END IF;

  SELECT COALESCE(max(ak.generation), 0) + 1 INTO v_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor;

  UPDATE public.account_keys SET superseded_at = now()
  WHERE user_id = v_actor AND superseded_at IS NULL;

  INSERT INTO public.account_keys (user_id, generation, identity_public_key, encryption_public_key, endorsement)
  VALUES (v_actor, v_generation, p_identity_public_key, p_encryption_public_key, p_endorsement);

  INSERT INTO public.account_devices (user_id, label, session_id)
  VALUES (v_actor, v_label, (auth.jwt() ->> 'session_id')::uuid)
  ON CONFLICT (user_id, session_id) WHERE session_id IS NOT NULL
  DO UPDATE SET label = EXCLUDED.label
  RETURNING id INTO v_device_id;

  PERFORM realtime.send(
    jsonb_build_object('group_id', affected.group_id),
    'keyring',
    'group:' || affected.group_id::text,
    true
  )
  FROM (
    SELECT g.id AS group_id
    FROM public.groups g
    WHERE g.current_epoch IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = g.id AND gm.user_id = v_actor
          AND gm.status IN ('invited', 'accepted')
      )
  ) AS affected;

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', gm.group_id)
  )
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id AND g.current_epoch IS NOT NULL
  WHERE gm.status = 'invited'
    AND EXISTS (
      SELECT 1 FROM public.group_members actor_gm
      WHERE actor_gm.group_id = gm.group_id AND actor_gm.user_id = v_actor
        AND actor_gm.status IN ('invited', 'accepted')
    );

  RETURN jsonb_build_object('generation', v_generation, 'deviceId', v_device_id);
END;
$$;

REVOKE ALL ON FUNCTION public.register_account_keys(bytea, bytea, bytea, text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.register_account_keys(bytea, bytea, bytea, text)
  TO authenticated;

REVOKE ALL ON FUNCTION public.current_user_id() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.assert_live_device_session(uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.register_account_keys(bytea, bytea, bytea, text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.register_account_keys(bytea, bytea, bytea, text)
  TO authenticated;
