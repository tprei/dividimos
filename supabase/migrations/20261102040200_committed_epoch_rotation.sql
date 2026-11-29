-- Committed overloads of the keyring lifecycle RPCs. Each takes the creator's
-- epoch proof as three required parameters with no defaults, so calls that omit
-- them keep resolving to the proof-free overloads. The signature is stored
-- unverified; readers verify it against the creator's identity key, and the
-- creator generation must be the caller's active generation.
-- Wraps may target any registered generation of a recipient; which generation a client trusts is the client's decision.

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

REVOKE ALL ON FUNCTION public.initialize_group_keyring(uuid, jsonb, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.initialize_group_keyring(uuid, jsonb, bytea, bytea, integer)
  TO authenticated;

CREATE FUNCTION public.rotate_group_epoch(
  p_group_id uuid,
  p_expected_epoch integer,
  p_wraps jsonb,
  p_commitment bytea,
  p_signature bytea,
  p_creator_generation integer
) RETURNS jsonb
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

  PERFORM public.assert_epoch_proof_creator(
    v_actor, p_commitment, p_signature, p_creator_generation
  );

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

  INSERT INTO public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
  VALUES (p_group_id, v_new_epoch, v_actor, p_commitment, p_signature, p_creator_generation);

  UPDATE public.groups
  SET current_epoch = v_new_epoch, rotation_required_at = NULL
  WHERE id = p_group_id;

  IF public.store_keyring_wraps(p_group_id, v_actor, p_wraps) <> v_member_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND (is_active OR sealed_keyring IS NOT NULL);

  DELETE FROM guest_credentials.claim_tokens ct
  WHERE EXISTS (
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

REVOKE ALL ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  TO authenticated;
