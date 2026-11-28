-- Group keyring lifecycle: first initialization (epoch 1), self-delivered
-- wraps, and epoch rotation. The server cannot verify signatures, so per the
-- trust rule it accepts exactly one wrap per accepted+invited member at ANY
-- registered generation of that member and leaves the trust decision (pinned
-- generation or verified endorsement chain) to the wrap-producing client.
-- Every wrap mutation funnels through store_keyring_wraps after the
-- caller-facing RPC proves the wrap set covers exactly the member set: one
-- row per member, distinct recipients, every recipient required, so two
-- generations of one member can never stand in for a missing member.
-- Rotation retires the group's invite link and live guest claim tokens,
-- because their sealed payloads carry the superseded keyring, is rate
-- limited per group and refuses to grow the epoch past 1000, the largest
-- wrap count store_keyring_wraps accepts per fulfillment.

CREATE FUNCTION public.initialize_group_keyring(p_group_id uuid, p_wraps jsonb)
RETURNS void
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

  INSERT INTO public.group_epochs (group_id, epoch, created_by)
  VALUES (p_group_id, 1, v_actor);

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

REVOKE ALL ON FUNCTION public.initialize_group_keyring(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.initialize_group_keyring(uuid, jsonb) TO authenticated;

CREATE FUNCTION public.upload_self_wraps(p_group_id uuid, p_wraps jsonb)
RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_generation integer;
  v_current_epoch integer;
  v_invalid integer;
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
           count(*),
           count(DISTINCT w.epoch)
    INTO v_invalid, v_row_count, v_distinct_epochs
    FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer);
  EXCEPTION
    WHEN data_exception THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  IF v_current_epoch IS NULL OR v_invalid > 0 OR v_distinct_epochs > v_current_epoch
     OR v_row_count <> v_distinct_epochs THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.store_keyring_wraps(p_group_id, v_actor, p_wraps);
END;
$$;

REVOKE ALL ON FUNCTION public.upload_self_wraps(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upload_self_wraps(uuid, jsonb) TO authenticated;

CREATE FUNCTION public.rotate_group_epoch(p_group_id uuid, p_expected_epoch integer, p_wraps jsonb)
RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_current_epoch integer;
  v_new_epoch integer;
  v_member_count integer;
  v_missing_keys integer;
  v_wrap_count integer;
  v_recipient_count integer;
  v_matched integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_expected_epoch IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT current_epoch INTO v_current_epoch FROM public.groups WHERE id = p_group_id;
  IF v_current_epoch IS NULL OR v_current_epoch <> p_expected_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;

  IF v_current_epoch >= 1000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_limit';
  END IF;

  IF NOT public.increment_rate_limit('keyring.rotate', p_group_id::text, 12, 86400) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'rotate_rate_limited';
  END IF;

  IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' OR jsonb_array_length(p_wraps) < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_new_epoch := v_current_epoch + 1;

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
    WHERE w.epoch = v_new_epoch;
  EXCEPTION
    WHEN data_exception THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  IF v_wrap_count <> v_member_count
     OR v_recipient_count <> v_member_count
     OR v_matched <> v_member_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  INSERT INTO public.group_epochs (group_id, epoch, created_by)
  VALUES (p_group_id, v_new_epoch, v_actor);

  UPDATE public.groups
  SET current_epoch = v_new_epoch, rotation_required_at = NULL
  WHERE id = p_group_id;

  PERFORM public.store_keyring_wraps(p_group_id, v_actor, p_wraps);

  UPDATE public.group_invite_links SET is_active = false
  WHERE group_id = p_group_id AND is_active;

  DELETE FROM guest_credentials.claim_tokens ct
  WHERE ct.expires_at > now()
    AND EXISTS (
      SELECT 1
      FROM public.guests g
      JOIN public.expenses e ON e.id = g.expense_id
      WHERE g.id = ct.guest_id AND e.group_id = p_group_id
    );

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

  RETURN jsonb_build_object('epoch', v_new_epoch);
END;
$$;

REVOKE ALL ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb) TO authenticated;
