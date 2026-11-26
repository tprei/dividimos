-- Each RPC serializing on the per-user key lock (salt 73110922) checked the session only before
-- waiting for it, so a call queued behind a disconnect of its own session still ran once that
-- session was gone. They now re-check right after the lock. Every client calls the five-argument
-- revoke_device, so the four-argument form is dropped.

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

REVOKE ALL ON FUNCTION public.assert_live_device_session(uuid) FROM PUBLIC, anon, authenticated;

-- supersedes: public.register_account_keys(bytea, bytea, bytea, text) introduced 20261102011000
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

-- supersedes: public.register_device(text) introduced 20261102011000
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

REVOKE ALL ON FUNCTION public.register_device(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_device(text) TO authenticated;

-- supersedes: public.revoke_device(uuid, bytea, bytea, bytea, integer) introduced 20261102031000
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
  WHERE g.id = ANY(v_groups) AND g.current_epoch IS NOT NULL;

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

REVOKE ALL ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer)
  TO authenticated;

-- supersedes: public.revoke_device(uuid, bytea, bytea, bytea) introduced 20261102031000
DROP FUNCTION public.revoke_device(uuid, bytea, bytea, bytea);

-- supersedes: public.store_account_key_backup(integer, bytea, bytea) introduced 20261102011400
CREATE OR REPLACE FUNCTION public.store_account_key_backup(
  p_generation integer,
  p_credential_id_digest bytea,
  p_sealed_bundle bytea
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_active_generation integer;
  v_backup_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_generation IS NULL OR p_generation < 1
     OR p_credential_id_digest IS NULL OR octet_length(p_credential_id_digest) <> 32
     OR p_sealed_bundle IS NULL OR octet_length(p_sealed_bundle) < 1
     OR octet_length(p_sealed_bundle) > 1024 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM public.assert_live_device_session(v_actor);

  SELECT ak.generation INTO v_active_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  IF p_generation <> v_active_generation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  DELETE FROM public.account_key_backups b
  WHERE b.user_id = v_actor AND b.generation <> v_active_generation;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_key_backups b
    WHERE b.user_id = v_actor AND b.credential_id_digest = p_credential_id_digest
  )
     AND (
       SELECT count(*) FROM public.account_key_backups b
       WHERE b.user_id = v_actor
     ) >= 10 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'too_many_backups';
  END IF;

  INSERT INTO public.account_key_backups
    (user_id, generation, credential_id_digest, sealed_bundle)
  VALUES
    (v_actor, v_active_generation, p_credential_id_digest, p_sealed_bundle)
  ON CONFLICT (user_id, credential_id_digest) DO UPDATE
    SET generation = EXCLUDED.generation,
        sealed_bundle = EXCLUDED.sealed_bundle
  RETURNING id INTO v_backup_id;

  RETURN jsonb_build_object('id', v_backup_id);
END;
$$;

REVOKE ALL ON FUNCTION public.store_account_key_backup(integer, bytea, bytea)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_account_key_backup(integer, bytea, bytea)
  TO authenticated;
