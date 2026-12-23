CREATE OR REPLACE FUNCTION public.invite_member(p_group_id uuid, p_user_id uuid, p_wraps jsonb) RETURNS jsonb
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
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
  v_awaits_release boolean;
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

    IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_awaits_release := jsonb_array_length(p_wraps) = 0;
    IF v_awaits_release AND NOT EXISTS (
      SELECT 1 FROM public.account_keys ak
      WHERE ak.user_id = p_user_id AND ak.superseded_at IS NULL
        AND ak.generation > 1 AND ak.endorsement IS NULL
    ) THEN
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

    IF NOT v_awaits_release AND (v_wrong_recipient > 0
       OR v_generation_count <> 1
       OR v_unregistered
       OR v_wrap_count <> v_current_epoch
       OR v_epoch_count <> v_current_epoch
       OR EXISTS (
         SELECT 1
         FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer)
         WHERE w.epoch < 1 OR w.epoch > v_current_epoch
       )) THEN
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

  v_event_id := public.emit_ledger_event(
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
$$;

REVOKE ALL ON FUNCTION public.invite_member(p_group_id uuid, p_user_id uuid, p_wraps jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.invite_member(p_group_id uuid, p_user_id uuid, p_wraps jsonb) TO "service_role";
GRANT ALL ON FUNCTION public.invite_member(p_group_id uuid, p_user_id uuid, p_wraps jsonb) TO "authenticated";
