SET lock_timeout = '5s';

CREATE FUNCTION public.assert_epoch_proof_creator(
  p_actor uuid,
  p_commitment bytea,
  p_signature bytea,
  p_creator_generation integer
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_active_generation integer;
BEGIN
  IF octet_length(p_commitment) IS DISTINCT FROM 32
     OR octet_length(p_signature) IS DISTINCT FROM 64
     OR p_creator_generation IS NULL
     OR p_creator_generation < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT ak.generation INTO v_active_generation
  FROM public.account_keys ak
  WHERE ak.user_id = p_actor AND ak.superseded_at IS NULL;

  IF v_active_generation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  IF v_active_generation <> p_creator_generation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;
END;
$$;

CREATE FUNCTION public.initialize_group_keyring(
  p_group_id uuid,
  p_wraps jsonb,
  p_commitment bytea,
  p_signature bytea,
  p_creator_generation integer
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_member_count integer;
  v_missing_keys integer;
  v_wrap_count integer;
  v_recipient_count integer;
  v_matched integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  IF (SELECT current_epoch FROM public.groups WHERE id = p_group_id) IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'keyring_exists';
  END IF;

  PERFORM public.assert_epoch_proof_creator(
    v_actor, p_commitment, p_signature, p_creator_generation
  );

  IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' OR jsonb_array_length(p_wraps) < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT count(*) INTO v_missing_keys
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id
    AND gm.status IN ('invited', 'accepted')
    AND NOT EXISTS (
      SELECT 1 FROM public.account_keys ak
      WHERE ak.user_id = gm.user_id AND ak.superseded_at IS NULL
    );
  IF v_missing_keys > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'recipient_has_no_keys';
  END IF;

  SELECT count(*) INTO v_member_count
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id AND gm.status IN ('invited', 'accepted');

  BEGIN
    SELECT count(*), count(DISTINCT w."recipientId") INTO v_wrap_count, v_recipient_count
    FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer);

    SELECT count(DISTINCT gm.user_id) INTO v_matched
    FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer)
    JOIN public.group_members gm
      ON gm.group_id = p_group_id AND gm.status IN ('invited', 'accepted') AND gm.user_id = w."recipientId"
    JOIN public.account_keys ak
      ON ak.user_id = w."recipientId" AND ak.generation = w."recipientGeneration"
    WHERE w.epoch = 1;
  EXCEPTION
    WHEN data_exception THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  IF v_wrap_count <> v_member_count
     OR v_recipient_count <> v_member_count
     OR v_matched <> v_member_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  INSERT INTO public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
  VALUES (p_group_id, 1, v_actor, p_commitment, p_signature, p_creator_generation);

  UPDATE public.groups SET current_epoch = 1 WHERE id = p_group_id;

  IF public.store_keyring_wraps(p_group_id, v_actor, p_wraps) <> v_member_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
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

ALTER TABLE public.groups
  VALIDATE CONSTRAINT groups_closed_dm_unflagged;

CREATE OR REPLACE FUNCTION public.upload_self_wraps(p_group_id uuid, p_wraps jsonb)
RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_generation integer;
  v_current_epoch integer;
  v_invalid integer;
  v_stale integer;
  v_row_count integer;
  v_distinct_epochs integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  SELECT ak.generation INTO v_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  SELECT current_epoch INTO v_current_epoch
  FROM public.groups WHERE id = p_group_id;

  IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' OR jsonb_array_length(p_wraps) < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  BEGIN
    SELECT count(*) FILTER (WHERE NOT (
             w."recipientId" = v_actor
             AND w."recipientGeneration" = v_generation
             AND EXISTS (
               SELECT 1 FROM public.group_epochs ge
               WHERE ge.group_id = p_group_id AND ge.epoch = w.epoch
             )
           )),
           count(*) FILTER (WHERE w."recipientId" = v_actor
             AND w."recipientGeneration" >= 1
             AND w."recipientGeneration" <> v_generation),
           count(*),
           count(DISTINCT w.epoch)
    INTO v_invalid, v_stale, v_row_count, v_distinct_epochs
    FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer);
  EXCEPTION
    WHEN data_exception THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  IF v_stale > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  IF v_current_epoch IS NULL OR v_invalid > 0 OR v_distinct_epochs > v_current_epoch
     OR v_row_count <> v_distinct_epochs THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.store_keyring_wraps(p_group_id, v_actor, p_wraps);
END;
$$;

CREATE OR REPLACE FUNCTION public.store_keyring_wraps(p_group_id uuid, p_actor uuid, p_wraps jsonb)
RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_wrap jsonb;
  v_epoch integer;
  v_recipient uuid;
  v_generation integer;
  v_sealed_text text;
  v_sealed bytea;
  v_inserted integer := 0;
  v_row_count integer;
BEGIN
  IF p_group_id IS NULL OR p_actor IS NULL
     OR jsonb_typeof(p_wraps) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_wraps) > 1000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  FOR v_wrap IN SELECT * FROM jsonb_array_elements(p_wraps) LOOP
    BEGIN
      IF v_wrap IS NULL OR jsonb_typeof(v_wrap) <> 'object' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      v_epoch := v_wrap->>'epoch';
      v_recipient := v_wrap->>'recipientId';
      v_generation := v_wrap->>'recipientGeneration';
      v_sealed_text := v_wrap->>'sealed';

      IF v_epoch IS NULL OR v_epoch < 1
         OR v_recipient IS NULL
         OR v_generation IS NULL OR v_generation < 1
         OR v_sealed_text IS NULL OR v_sealed_text !~* '^\\x([0-9a-f]{2})+$' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;

      v_sealed := decode(substr(v_sealed_text, 3), 'hex');
    EXCEPTION
      WHEN data_exception THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END;

    IF octet_length(v_sealed) < 1 OR octet_length(v_sealed) > 256 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.group_epochs ge
      WHERE ge.group_id = p_group_id AND ge.epoch = v_epoch
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    -- Only the active generation takes a new epoch key: a superseded one can
    -- belong to a device that was revoked.
    IF NOT EXISTS (
      SELECT 1 FROM public.account_keys ak
      WHERE ak.user_id = v_recipient
        AND ak.generation = v_generation
        AND ak.superseded_at IS NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
    END IF;

    INSERT INTO public.keyring_wraps (group_id, epoch, recipient_id, recipient_generation, sealed, created_by)
    VALUES (p_group_id, v_epoch, v_recipient, v_generation, v_sealed, p_actor)
    ON CONFLICT (group_id, epoch, recipient_id, recipient_generation) DO NOTHING;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    v_inserted := v_inserted + v_row_count;
  END LOOP;

  RETURN v_inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_keyring_wraps_complete(p_group_id uuid, p_epoch integer, p_wraps jsonb)
RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_missing_keys integer;
  v_wrap_count integer;
  v_recipient_count integer;
  v_matched integer;
  v_uncovered integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_epoch IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' OR jsonb_array_length(p_wraps) < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT count(*) INTO v_missing_keys
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id
    AND gm.status IN ('invited', 'accepted')
    AND NOT EXISTS (
      SELECT 1 FROM public.account_keys ak
      WHERE ak.user_id = gm.user_id AND ak.superseded_at IS NULL
    );
  IF v_missing_keys > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'recipient_has_no_keys';
  END IF;

  BEGIN
    SELECT count(*), count(DISTINCT w."recipientId") INTO v_wrap_count, v_recipient_count
    FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer);

    SELECT count(*) INTO v_matched
    FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer)
    WHERE w.epoch = p_epoch
      AND EXISTS (
        SELECT 1
        FROM public.group_members gm
        JOIN public.account_keys ak ON ak.user_id = gm.user_id
        WHERE gm.group_id = p_group_id
          AND gm.status IN ('invited', 'accepted')
          AND gm.user_id = w."recipientId"
          AND ak.generation = w."recipientGeneration"
          AND ak.superseded_at IS NULL
      );

    SELECT count(*) INTO v_uncovered
    FROM public.group_members gm
    JOIN public.account_keys ak ON ak.user_id = gm.user_id AND ak.superseded_at IS NULL
    WHERE gm.group_id = p_group_id
      AND gm.status IN ('invited', 'accepted')
      AND (gm.user_id = v_actor OR ak.generation = 1 OR ak.endorsement IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1
        FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer)
        WHERE w.epoch = p_epoch
          AND w."recipientId" = gm.user_id
          AND w."recipientGeneration" = ak.generation
      );
  EXCEPTION
    WHEN data_exception THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  IF v_wrap_count <> v_recipient_count
     OR v_matched <> v_wrap_count
     OR v_uncovered > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  RETURN v_wrap_count;
END;
$$;

REVOKE ALL ON FUNCTION public.store_keyring_wraps(uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.store_keyring_wraps(uuid, uuid, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.upload_self_wraps(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.upload_self_wraps(uuid, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.assert_keyring_wraps_complete(uuid, integer, jsonb)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.assert_epoch_proof_creator(uuid, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.initialize_group_keyring(uuid, jsonb, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.initialize_group_keyring(uuid, jsonb, bytea, bytea, integer)
  TO authenticated;

REVOKE ALL ON FUNCTION public.upload_self_wraps(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.upload_self_wraps(uuid, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.store_keyring_wraps(uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.store_keyring_wraps(uuid, uuid, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.assert_keyring_wraps_complete(uuid, integer, jsonb)
  FROM PUBLIC, anon, authenticated;
