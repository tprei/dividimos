-- Keyed membership RPCs take client-minted group ids and keyring wraps:
-- group creation initializes epoch 1 with exactly one wrap per
-- accepted+invited member at any registered generation (the same
-- completeness rule as initialize_group_keyring), and an invitation into a
-- keyringed group delivers the invitee's wraps for every live epoch. Groups
-- created by the plaintext expense path have no keyring, so an invitation
-- with null wraps stays valid only there. The server reads wrap ownership,
-- never wrap content. Opening an existing DM needs no wraps; creating one
-- without them answers keyring_required, so a client only mints and wraps
-- an epoch key when the DM is new. The keyless overloads stay callable until
-- the client moves to these; each keyed overload requires a parameter the
-- keyless one lacks, so a call always resolves to exactly one overload.

CREATE FUNCTION public.assert_keyring_wraps_complete(p_group_id uuid, p_epoch integer, p_wraps jsonb)
RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_member_count integer;
  v_missing_keys integer;
  v_wrap_count integer;
  v_recipient_count integer;
  v_matched integer;
BEGIN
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
    WHERE w.epoch = p_epoch;
  EXCEPTION
    WHEN data_exception THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  IF v_wrap_count <> v_member_count
     OR v_recipient_count <> v_member_count
     OR v_matched <> v_member_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  RETURN v_member_count;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_keyring_wraps_complete(uuid, integer, jsonb)
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.create_group(
  p_group_id uuid,
  p_name text,
  p_member_ids uuid[],
  p_wraps jsonb
) RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
  v_name text;
  v_clean_member_ids uuid[];
  v_group_id uuid;
  v_ledger_version bigint;
  v_event_id bigint;
  v_subject_user_id uuid;
  v_member_count integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_name := btrim(p_name);
  IF v_name IS NULL OR length(v_name) < 1 OR length(v_name) > 80 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_name';
  END IF;

  IF cardinality(p_member_ids) > 50 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF EXISTS (SELECT 1 FROM public.groups WHERE id = p_group_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT u ORDER BY u), ARRAY[]::uuid[])
  INTO v_clean_member_ids
  FROM unnest(COALESCE(p_member_ids, ARRAY[]::uuid[])) AS u
  WHERE u <> v_actor;

  IF COALESCE(array_length(v_clean_member_ids, 1), 0) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM unnest(v_clean_member_ids) AS target_user_id
      WHERE NOT EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id = target_user_id AND u.onboarded AND u.deleted_at IS NULL
      )
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
    END IF;
    PERFORM public.assert_user_contact_allowed(v_actor, u)
    FROM unnest(v_clean_member_ids) AS u;

    IF EXISTS (
      SELECT 1 FROM unnest(v_clean_member_ids) AS target_user_id
      WHERE (
        SELECT count(*)
        FROM public.group_members gm
        WHERE gm.user_id = target_user_id
          AND gm.status = 'invited'
          AND gm.invited_by = v_actor
      ) >= 10
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invite_limit';
    END IF;
  END IF;

  IF NOT public.increment_rate_limit('group_creates', v_actor::text, 30, 3600) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_rate_limited';
  END IF;

  BEGIN
    INSERT INTO public.groups (id, kind, name, creator_id)
    VALUES (p_group_id, 'group', v_name, v_actor)
    RETURNING id, ledger_version INTO v_group_id, v_ledger_version;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
  VALUES (v_group_id, v_actor, 'accepted', now());

  IF COALESCE(array_length(v_clean_member_ids, 1), 0) > 0 THEN
    INSERT INTO public.group_members (group_id, user_id, status, invited_by)
    SELECT v_group_id, u, 'invited', v_actor
    FROM unnest(v_clean_member_ids) AS u;
  END IF;

  v_member_count := public.assert_keyring_wraps_complete(v_group_id, 1, p_wraps);

  INSERT INTO public.group_epochs (group_id, epoch, created_by)
  VALUES (v_group_id, 1, v_actor);

  UPDATE public.groups SET current_epoch = 1 WHERE id = v_group_id;

  IF public.store_keyring_wraps(v_group_id, v_actor, p_wraps) <> v_member_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  IF COALESCE(array_length(v_clean_member_ids, 1), 0) > 0 THEN
    v_subject_user_id := CASE WHEN array_length(v_clean_member_ids, 1) = 1 THEN v_clean_member_ids[1] ELSE NULL END;
    v_event_id := public.emit_event(
      v_group_id,
      'member_invited',
      v_actor,
      p_subject_user_id => v_subject_user_id,
      p_payload => jsonb_build_object('userIds', to_jsonb(v_clean_member_ids))
    );
    PERFORM public.broadcast_group(v_group_id, v_ledger_version, v_event_id);
    PERFORM public.broadcast_user(u, v_group_id) FROM unnest(v_clean_member_ids) AS u;
  ELSE
    v_event_id := NULL;
  END IF;

  PERFORM realtime.send(
    jsonb_build_object('group_id', v_group_id),
    'keyring',
    'group:' || v_group_id::text,
    true
  );

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', v_group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = v_group_id AND gm.status = 'invited';

  RETURN jsonb_build_object(
    'groupId', v_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_group(uuid, text, uuid[], jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_group(uuid, text, uuid[], jsonb)
  TO service_role, authenticated;

CREATE FUNCTION public.get_or_create_dm(
  p_user_id uuid,
  p_wraps jsonb,
  p_group_id uuid DEFAULT NULL
) RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
  v_user_a uuid;
  v_user_b uuid;
  v_group_id uuid;
  v_ledger_version bigint;
  v_created boolean;
  v_event_id bigint;
  v_attempt integer;
  v_member_count integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_user_id AND u.onboarded AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, p_user_id);

  v_user_a := LEAST(v_actor, p_user_id);
  v_user_b := GREATEST(v_actor, p_user_id);

  SELECT id, ledger_version INTO v_group_id, v_ledger_version
  FROM public.groups
  WHERE dm_user_a = v_user_a AND dm_user_b = v_user_b
  FOR UPDATE;

  IF v_group_id IS NOT NULL THEN
    v_created := false;
  ELSE
    IF p_group_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'keyring_required';
    END IF;

    IF EXISTS (SELECT 1 FROM public.groups WHERE id = p_group_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    IF NOT public.increment_rate_limit('dm_creates', v_actor::text, 30, 3600) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_rate_limited';
    END IF;

    FOR v_attempt IN 1 .. 2 LOOP
      BEGIN
        INSERT INTO public.groups (id, kind, name, creator_id, dm_user_a, dm_user_b)
        VALUES (p_group_id, 'dm', '', v_actor, v_user_a, v_user_b)
        ON CONFLICT (dm_user_a, dm_user_b) DO NOTHING
        RETURNING id, ledger_version INTO v_group_id, v_ledger_version;
      EXCEPTION
        WHEN unique_violation THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END;

      IF v_group_id IS NOT NULL THEN
        v_created := true;
        EXIT;
      END IF;

      SELECT id, ledger_version INTO v_group_id, v_ledger_version
      FROM public.groups
      WHERE dm_user_a = v_user_a AND dm_user_b = v_user_b
      FOR UPDATE;

      IF v_group_id IS NOT NULL THEN
        v_created := false;
        EXIT;
      END IF;

      IF v_attempt = 2 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_not_found';
      END IF;
    END LOOP;
  END IF;

  PERFORM public.lock_group(v_group_id);

  IF EXISTS (
    SELECT 1 FROM public.dm_opt_outs
    WHERE user_id = p_user_id AND other_user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = v_group_id AND user_id IN (v_actor, p_user_id)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  IF v_created THEN
    INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
    VALUES (v_group_id, v_actor, 'accepted', now());

    INSERT INTO public.group_members (group_id, user_id, status, invited_by)
    VALUES (v_group_id, p_user_id, 'invited', v_actor);

    v_member_count := public.assert_keyring_wraps_complete(v_group_id, 1, p_wraps);

    INSERT INTO public.group_epochs (group_id, epoch, created_by)
    VALUES (v_group_id, 1, v_actor);

    UPDATE public.groups SET current_epoch = 1 WHERE id = v_group_id;

    IF public.store_keyring_wraps(v_group_id, v_actor, p_wraps) <> v_member_count THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
    END IF;

    v_event_id := public.emit_event(
      v_group_id,
      'member_invited',
      v_actor,
      p_subject_user_id => p_user_id,
      p_payload => jsonb_build_object('userIds', jsonb_build_array(p_user_id))
    );

    PERFORM public.broadcast_user(p_user_id, v_group_id);
  END IF;

  DELETE FROM public.dm_opt_outs
  WHERE user_id = v_actor AND other_user_id = p_user_id;

  RETURN jsonb_build_object(
    'groupId', v_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id,
    'created', v_created
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_or_create_dm(uuid, jsonb, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_dm(uuid, jsonb, uuid)
  TO service_role, authenticated;

CREATE FUNCTION public.invite_member(
  p_group_id uuid,
  p_user_id uuid,
  p_wraps jsonb
) RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
  v_creator_id uuid;
  v_status member_status;
  v_ledger_version bigint;
  v_event_id bigint;
  v_current_epoch integer;
  v_wrap_count integer;
  v_epoch_count integer;
  v_wrong_recipient integer;
  v_generation_count integer;
  v_unregistered boolean;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);
  PERFORM public.assert_dm_pair_allowed(p_group_id, p_user_id);

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_user_id AND u.onboarded AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  SELECT creator_id, ledger_version INTO v_creator_id, v_ledger_version FROM public.groups WHERE id = p_group_id;

  IF EXISTS (SELECT 1 FROM public.group_member_exclusions WHERE group_id = p_group_id AND user_id = p_user_id) THEN
    IF v_actor = v_creator_id THEN
      DELETE FROM public.group_member_exclusions WHERE group_id = p_group_id AND user_id = p_user_id;
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
    END IF;
  END IF;

  SELECT status INTO v_status FROM public.group_members WHERE group_id = p_group_id AND user_id = p_user_id;
  IF FOUND THEN
    IF v_status = 'accepted' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'already_member';
    ELSIF v_status = 'invited' THEN
      SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;
      RETURN jsonb_build_object(
        'groupId', p_group_id,
        'ledgerVersion', v_ledger_version,
        'eventId', NULL
      );
    END IF;
  END IF;
  PERFORM public.assert_user_contact_allowed(v_actor, p_user_id);

  IF (
    SELECT count(*)
    FROM public.group_members gm
    WHERE gm.user_id = p_user_id
      AND gm.status = 'invited'
      AND gm.invited_by = v_actor
  ) >= 10 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invite_limit';
  END IF;

  IF NOT public.increment_rate_limit('invites_sent', v_actor::text, 100, 3600) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invite_rate_limited';
  END IF;

  SELECT current_epoch INTO v_current_epoch
  FROM public.groups WHERE id = p_group_id;

  IF v_current_epoch IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.account_keys ak
      WHERE ak.user_id = p_user_id AND ak.superseded_at IS NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'recipient_has_no_keys';
    END IF;

    IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' OR jsonb_array_length(p_wraps) < 1 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    BEGIN
      SELECT count(*),
             count(DISTINCT w.epoch),
             count(*) FILTER (WHERE w."recipientId" <> p_user_id),
             count(DISTINCT w."recipientGeneration"),
             bool_or(NOT EXISTS (
               SELECT 1 FROM public.account_keys ak
               WHERE ak.user_id = p_user_id AND ak.generation = w."recipientGeneration"
             ))
        INTO v_wrap_count, v_epoch_count, v_wrong_recipient, v_generation_count, v_unregistered
        FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer);
    EXCEPTION
      WHEN data_exception THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END;

    IF v_wrong_recipient > 0
       OR v_generation_count <> 1
       OR v_unregistered
       OR v_wrap_count <> v_current_epoch
       OR v_epoch_count <> v_current_epoch
       OR EXISTS (
         SELECT 1
         FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer)
         WHERE w.epoch < 1 OR w.epoch > v_current_epoch
       ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
    END IF;
  ELSIF p_wraps IS NOT NULL
        AND jsonb_typeof(p_wraps) = 'array'
        AND jsonb_array_length(p_wraps) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  INSERT INTO public.group_members (group_id, user_id, status, invited_by)
  VALUES (p_group_id, p_user_id, 'invited', v_actor);

  IF v_current_epoch IS NOT NULL THEN
    PERFORM public.store_keyring_wraps(p_group_id, v_actor, p_wraps);
  END IF;

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_event(
    p_group_id,
    'member_invited',
    v_actor,
    p_subject_user_id => p_user_id,
    p_payload => jsonb_build_object('userIds', jsonb_build_array(p_user_id))
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);
  PERFORM public.broadcast_user(p_user_id, p_group_id);

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.invite_member(uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invite_member(uuid, uuid, jsonb)
  TO service_role, authenticated;
