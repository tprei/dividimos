SET lock_timeout = '5s';

CREATE FUNCTION public.touch_device(p_device_id uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_device_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.account_devices
  SET last_seen_at = now()
  WHERE id = p_device_id AND user_id = v_actor AND revoked_at IS NULL
    AND session_id = (auth.jwt() ->> 'session_id')::uuid;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'device_not_found';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_my_devices() RETURNS jsonb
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
          'id', d.id,
          'label', d.label,
          'createdAt', d.created_at,
          'lastSeenAt', d.last_seen_at,
          'revokedAt', d.revoked_at,
          'current', COALESCE(d.session_id = (auth.jwt() ->> 'session_id')::uuid, false)
            AND d.revoked_at IS NULL
        ) ORDER BY d.created_at, d.id
      ),
      '[]'::jsonb
    )
    FROM public.account_devices d
    WHERE d.user_id = v_actor
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.register_device(p_label text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_label text;
  v_session_id uuid;
  v_device_id uuid;
BEGIN
  v_actor := public.current_user_id();

  v_label := btrim(p_label);
  IF v_label IS NULL OR length(v_label) < 1 OR length(v_label) > 60 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM public.assert_live_device_session(v_actor);

  v_session_id := (auth.jwt() ->> 'session_id')::uuid;

  UPDATE public.account_devices d
  SET label = v_label
  WHERE d.user_id = v_actor AND d.session_id = v_session_id AND d.revoked_at IS NULL
  RETURNING d.id INTO v_device_id;

  IF FOUND THEN
    RETURN jsonb_build_object('deviceId', v_device_id);
  END IF;

  IF (
    SELECT count(*)
    FROM public.account_devices d
    WHERE d.user_id = v_actor AND d.revoked_at IS NULL
  ) >= 20 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'too_many_devices';
  END IF;

  INSERT INTO public.account_devices (user_id, label, session_id)
  VALUES (v_actor, v_label, v_session_id)
  ON CONFLICT (user_id, session_id) WHERE session_id IS NOT NULL
  DO UPDATE SET label = EXCLUDED.label
  RETURNING id INTO v_device_id;

  RETURN jsonb_build_object('deviceId', v_device_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_dm_open(p_group_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.groups
    WHERE id = p_group_id AND kind = 'dm' AND dm_closed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_closed';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.flag_group_keyring_rotation(p_group_id uuid)
RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.groups g
  SET rotation_required_at = now()
  WHERE g.id = p_group_id
    AND g.current_epoch IS NOT NULL
    AND g.dm_closed_at IS NULL;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  PERFORM realtime.send(
    jsonb_build_object('group_id', p_group_id),
    'keyring',
    'group:' || p_group_id::text,
    true
  );

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', p_group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id AND gm.status = 'invited';
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_device(
  p_device_id uuid,
  p_identity_public_key bytea,
  p_encryption_public_key bytea,
  p_endorsement bytea,
  p_expected_generation integer
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_session_id uuid;
  v_current_session uuid;
  v_revoked_at timestamptz;
  v_groups uuid[];
  v_flagged uuid[];
  v_group_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_device_id IS NULL
     OR p_identity_public_key IS NULL OR octet_length(p_identity_public_key) <> 32
     OR p_encryption_public_key IS NULL OR octet_length(p_encryption_public_key) <> 32
     OR p_endorsement IS NULL OR octet_length(p_endorsement) <> 64
     OR p_expected_generation IS NULL OR p_expected_generation < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT COALESCE(array_agg(g.id ORDER BY g.id), ARRAY[]::uuid[]) INTO v_groups
  FROM public.groups g
  WHERE EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = g.id AND gm.user_id = v_actor
      AND gm.status IN ('invited', 'accepted')
  );

  FOREACH v_group_id IN ARRAY v_groups LOOP
    PERFORM public.lock_group(v_group_id);
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM public.assert_live_device_session(v_actor);

  SELECT d.session_id, d.revoked_at INTO v_session_id, v_revoked_at
  FROM public.account_devices d
  WHERE d.id = p_device_id AND d.user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'device_not_found';
  END IF;

  v_current_session := (auth.jwt() ->> 'session_id')::uuid;
  IF v_session_id IS NOT NULL AND v_session_id = v_current_session THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  IF v_revoked_at IS NOT NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_expected_generation
      AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  UPDATE public.account_keys SET superseded_at = now()
  WHERE user_id = v_actor AND superseded_at IS NULL;

  INSERT INTO public.account_keys (user_id, generation, identity_public_key, encryption_public_key, endorsement)
  VALUES (v_actor, p_expected_generation + 1, p_identity_public_key, p_encryption_public_key, p_endorsement);

  IF v_session_id IS NOT NULL THEN
    DELETE FROM auth.sessions WHERE id = v_session_id;
  END IF;

  UPDATE public.account_devices SET revoked_at = now()
  WHERE id = p_device_id AND user_id = v_actor;

  SELECT COALESCE(array_agg(g.id ORDER BY g.id), ARRAY[]::uuid[]) INTO v_flagged
  FROM public.groups g
  WHERE g.id = ANY(v_groups) AND g.current_epoch IS NOT NULL AND g.dm_closed_at IS NULL;

  UPDATE public.groups SET rotation_required_at = now()
  WHERE id = ANY(v_flagged);

  PERFORM realtime.send(
    jsonb_build_object('group_id', flagged_group_id),
    'keyring',
    'group:' || flagged_group_id::text,
    true
  )
  FROM unnest(v_flagged) AS flagged_group_id;

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', gm.group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = ANY(v_flagged) AND gm.status = 'invited';
END;
$$;

ALTER TABLE public.groups
  ADD CONSTRAINT groups_closed_dm_unflagged
  CHECK (dm_closed_at IS NULL OR rotation_required_at IS NULL)
  NOT VALID;

REVOKE ALL ON FUNCTION public.register_device(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.register_device(text) TO authenticated;

REVOKE ALL ON FUNCTION public.list_my_devices() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.list_my_devices() TO authenticated;

REVOKE ALL ON FUNCTION public.touch_device(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.touch_device(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.flag_group_keyring_rotation(uuid)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.list_my_devices() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.list_my_devices() TO authenticated;

REVOKE ALL ON FUNCTION public.register_device(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.register_device(text) TO authenticated;

REVOKE ALL ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer)
  TO authenticated;

REVOKE ALL ON FUNCTION public.register_device(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.register_device(text) TO authenticated;

REVOKE ALL ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer)
  TO authenticated;

REVOKE ALL ON FUNCTION public.assert_dm_open(uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.flag_group_keyring_rotation(uuid)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer)
  TO authenticated;
