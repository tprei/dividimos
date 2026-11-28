-- Account key directory RPCs: registration with generation supersession,
-- public-key lookups scoped to shared groups, and the caller's device list.
-- Deleted accounts are rejected inside current_user_id(). Registration and
-- backup writes serialize on a dedicated per-user advisory key (salt
-- 73110922) so two concurrent registrations allocate generations N+1 and N+2
-- without touching the 27110200 delete-race key that current_user_id holds
-- in shared mode; a deadlock there would freeze every first-launch retry.
-- Device rows are one per auth session: registration upserts by session_id,
-- so a re-registered session keeps a single row, and revoking a device
-- deletes that session, registers the caller's new endorsed generation and
-- flags the keyringed groups, all in one transaction.

CREATE FUNCTION public.register_account_keys(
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

CREATE FUNCTION public.get_account_keys(p_user_ids uuid[]) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_user_ids IS NULL OR cardinality(p_user_ids) > 100 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT public.increment_rate_limit('account_keys.read', v_actor::text, 120, 60) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'keys_rate_limited';
  END IF;

  RETURN (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'userId', ak.user_id,
          'generation', ak.generation,
          'identityPublicKey', '\x' || encode(ak.identity_public_key, 'hex'),
          'encryptionPublicKey', '\x' || encode(ak.encryption_public_key, 'hex'),
          'endorsement', CASE WHEN ak.endorsement IS NULL THEN NULL
                         ELSE '\x' || encode(ak.endorsement, 'hex') END,
          'createdAt', ak.created_at,
          'supersededAt', ak.superseded_at
        ) ORDER BY ak.user_id, ak.generation
      ),
      '[]'::jsonb
    )
    FROM public.account_keys ak
    JOIN public.users u ON u.id = ak.user_id AND u.deleted_at IS NULL
    WHERE ak.user_id = ANY(p_user_ids)
      AND (
        ak.user_id = v_actor
        OR EXISTS (
          SELECT 1
          FROM public.group_members mine
          JOIN public.group_members theirs
            ON theirs.group_id = mine.group_id
           AND theirs.user_id = ak.user_id
           AND theirs.status IN ('invited', 'accepted')
          WHERE mine.user_id = v_actor
            AND mine.status IN ('invited', 'accepted')
        )
      )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_account_keys(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_account_keys(uuid[]) TO authenticated;

CREATE FUNCTION public.register_device(p_label text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_label text;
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

  IF (
    SELECT count(*)
    FROM public.account_devices d
    WHERE d.user_id = v_actor AND d.revoked_at IS NULL
  ) >= 20 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'too_many_devices';
  END IF;

  INSERT INTO public.account_devices (user_id, label, session_id)
  VALUES (v_actor, v_label, (auth.jwt() ->> 'session_id')::uuid)
  ON CONFLICT (user_id, session_id) WHERE session_id IS NOT NULL
  DO UPDATE SET label = EXCLUDED.label
  RETURNING id INTO v_device_id;

  RETURN jsonb_build_object('deviceId', v_device_id);
END;
$$;

REVOKE ALL ON FUNCTION public.register_device(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_device(text) TO authenticated;

CREATE FUNCTION public.list_my_devices() RETURNS jsonb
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
          'revokedAt', d.revoked_at
        ) ORDER BY d.created_at, d.id
      ),
      '[]'::jsonb
    )
    FROM public.account_devices d
    WHERE d.user_id = v_actor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.list_my_devices() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_devices() TO authenticated;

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

REVOKE ALL ON FUNCTION public.touch_device(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_device(uuid) TO authenticated;

CREATE FUNCTION public.revoke_device(
  p_device_id uuid,
  p_identity_public_key bytea,
  p_encryption_public_key bytea,
  p_endorsement bytea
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
  v_generation integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_device_id IS NULL
     OR p_identity_public_key IS NULL OR octet_length(p_identity_public_key) <> 32
     OR p_encryption_public_key IS NULL OR octet_length(p_encryption_public_key) <> 32
     OR p_endorsement IS NULL OR octet_length(p_endorsement) <> 64 THEN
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

  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));

  SELECT COALESCE(max(ak.generation), 0) + 1 INTO v_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor;

  UPDATE public.account_keys SET superseded_at = now()
  WHERE user_id = v_actor AND superseded_at IS NULL;

  INSERT INTO public.account_keys (user_id, generation, identity_public_key, encryption_public_key, endorsement)
  VALUES (v_actor, v_generation, p_identity_public_key, p_encryption_public_key, p_endorsement);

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

REVOKE ALL ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea)
  TO authenticated;
