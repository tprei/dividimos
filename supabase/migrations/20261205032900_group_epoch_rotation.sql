SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.rotate_group_epoch(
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
  v_rotation_required_at timestamptz;
  v_new_epoch integer;
  v_wrapped_count integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_expected_epoch IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_live_device_session(v_actor);
  PERFORM public.assert_member(p_group_id, v_actor);

  PERFORM public.assert_dm_open(p_group_id);

  SELECT current_epoch, rotation_required_at INTO v_current_epoch, v_rotation_required_at FROM public.groups WHERE id = p_group_id;
  IF v_current_epoch IS NULL OR v_current_epoch <> p_expected_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;

  IF v_current_epoch >= 1000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_limit';
  END IF;

  IF v_rotation_required_at IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  PERFORM public.assert_epoch_proof_creator(
    v_actor, p_commitment, p_signature, p_creator_generation
  );

  IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' OR jsonb_array_length(p_wraps) < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_new_epoch := v_current_epoch + 1;
  v_wrapped_count := public.assert_keyring_wraps_complete(p_group_id, v_new_epoch, p_wraps);

  INSERT INTO public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
  VALUES (p_group_id, v_new_epoch, v_actor, p_commitment, p_signature, p_creator_generation);

  UPDATE public.groups
  SET current_epoch = v_new_epoch, rotation_required_at = NULL
  WHERE id = p_group_id;

  IF public.store_keyring_wraps(p_group_id, v_actor, p_wraps) <> v_wrapped_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND (is_active OR sealed_keyring IS NOT NULL);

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

REVOKE ALL ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  TO authenticated;

REVOKE ALL ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  TO authenticated;

REVOKE ALL ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  TO authenticated;

REVOKE ALL ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  TO authenticated;

REVOKE ALL ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rotate_group_epoch(uuid, integer, jsonb, bytea, bytea, integer)
  TO authenticated;
