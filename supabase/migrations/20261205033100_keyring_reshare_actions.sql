SET lock_timeout = '5s';

CREATE FUNCTION public.fulfill_reshare(
  p_group_id uuid,
  p_user_id uuid,
  p_generation integer,
  p_wraps jsonb
)
RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_active_generation integer;
  v_current_epoch integer;
  v_covered integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_user_id IS NULL OR p_generation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.assert_member(p_group_id, v_actor);

  PERFORM public.lock_group(p_group_id);

  PERFORM public.assert_member(p_group_id, v_actor);

  IF p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = p_group_id
      AND gm.user_id = p_user_id
      AND gm.status IN ('invited', 'accepted')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
  END IF;

  SELECT ak.generation INTO v_active_generation
  FROM public.account_keys ak
  WHERE ak.user_id = p_user_id AND ak.superseded_at IS NULL;

  IF NOT FOUND OR v_active_generation <> p_generation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.keyring_discards kd
    WHERE kd.group_id = p_group_id
      AND kd.user_id = p_user_id
      AND kd.generation = p_generation
      AND kd.fulfilled_by = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  SELECT current_epoch INTO v_current_epoch
  FROM public.groups WHERE id = p_group_id;

  IF v_current_epoch IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.keyring_wraps kw
    WHERE kw.group_id = p_group_id
      AND kw.epoch = v_current_epoch
      AND kw.recipient_id = p_user_id
      AND kw.recipient_generation = p_generation
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
  END IF;

  IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_wraps) <> v_current_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  BEGIN
    SELECT count(DISTINCT w.epoch) INTO v_covered
    FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer)
    WHERE w.epoch BETWEEN 1 AND v_current_epoch
      AND w."recipientId" = p_user_id
      AND w."recipientGeneration" = p_generation;
  EXCEPTION
    WHEN data_exception THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  IF v_covered <> v_current_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  PERFORM public.store_keyring_wraps(p_group_id, v_actor, p_wraps);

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

CREATE FUNCTION public.discard_my_wraps(p_group_id uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_generation integer;
BEGIN
  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_actor := public.current_user_id();

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  SELECT ak.generation INTO v_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF v_generation IS NOT NULL THEN
    WITH gone AS (
      DELETE FROM public.keyring_wraps kw
      WHERE kw.group_id = p_group_id
        AND kw.recipient_id = v_actor
        AND kw.recipient_generation = v_generation
      RETURNING kw.created_by
    )
    INSERT INTO public.keyring_discards (group_id, user_id, generation, fulfilled_by)
    SELECT DISTINCT p_group_id, v_actor, v_generation, gw.created_by
    FROM gone gw
    ON CONFLICT DO NOTHING;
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

REVOKE ALL ON FUNCTION public.fulfill_reshare(uuid, uuid, integer, jsonb)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.fulfill_reshare(uuid, uuid, integer, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.discard_my_wraps(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.discard_my_wraps(uuid) TO authenticated;
