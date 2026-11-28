-- Reshare fulfillment and keyring reads. A pending reshare is derived, not
-- stored: member M of group G is pending when M is accepted or invited, the
-- group has a keyring, and no wrap exists for (G, current_epoch, M, M's
-- ACTIVE generation) — whatever the generation number or endorsement, since
-- members on generation 1 or with endorsed keys have no other recovery path.
-- Any peer can then hand the target wraps for every existing epoch under that
-- exact generation; drift (target moved on, left, already covered) reports
-- request_obsolete instead of leaking stale key material. discard_my_wraps
-- records each discarded wrap's author in keyring_discards, and a recorded
-- author may never fulfill that (group, user, generation) again, so a
-- malicious auto-fulfiller cannot lock members out of the retry race.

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

REVOKE ALL ON FUNCTION public.fulfill_reshare(uuid, uuid, integer, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfill_reshare(uuid, uuid, integer, jsonb) TO authenticated;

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

REVOKE ALL ON FUNCTION public.discard_my_wraps(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.discard_my_wraps(uuid) TO authenticated;

CREATE FUNCTION public.get_group_keyring_state(p_group_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_state record;
  v_members jsonb;
  v_pending jsonb;
  v_my_generation integer;
  v_my_wraps jsonb;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  SELECT current_epoch, rotation_required_at INTO v_state
  FROM public.groups WHERE id = p_group_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'userId', gm.user_id,
        'status', gm.status,
        'generation', ak.generation
      ) ORDER BY gm.user_id
    ),
    '[]'::jsonb
  )
  INTO v_members
  FROM public.group_members gm
  LEFT JOIN public.account_keys ak
    ON ak.user_id = gm.user_id AND ak.superseded_at IS NULL
  WHERE gm.group_id = p_group_id AND gm.status IN ('invited', 'accepted');

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', gm.group_id,
        'userId', gm.user_id,
        'generation', ak.generation
      ) ORDER BY gm.user_id
    ),
    '[]'::jsonb
  )
  INTO v_pending
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id
  JOIN public.account_keys ak
    ON ak.user_id = gm.user_id
   AND ak.superseded_at IS NULL
  WHERE gm.group_id = p_group_id
    AND gm.status IN ('invited', 'accepted')
    AND gm.user_id <> v_actor
    AND g.current_epoch IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.group_members mine
      WHERE mine.group_id = gm.group_id
        AND mine.user_id = v_actor
        AND mine.status = 'accepted'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.keyring_wraps kw
      WHERE kw.group_id = gm.group_id
        AND kw.epoch = g.current_epoch
        AND kw.recipient_id = gm.user_id
        AND kw.recipient_generation = ak.generation
    );

  SELECT ak.generation INTO v_my_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF v_my_generation IS NULL THEN
    v_my_wraps := '[]'::jsonb;
  ELSE
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'epoch', kw.epoch,
          'sealed', '\x' || encode(kw.sealed, 'hex')
        ) ORDER BY kw.epoch
      ),
      '[]'::jsonb
    )
    INTO v_my_wraps
    FROM public.keyring_wraps kw
    WHERE kw.group_id = p_group_id
      AND kw.recipient_id = v_actor
      AND kw.recipient_generation = v_my_generation;
  END IF;

  RETURN jsonb_build_object(
    'currentEpoch', v_state.current_epoch,
    'rotationRequiredAt', v_state.rotation_required_at,
    'members', v_members,
    'pending', v_pending,
    'myWraps', v_my_wraps
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_group_keyring_state(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_group_keyring_state(uuid) TO authenticated;

CREATE FUNCTION public.get_my_keyring_state() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_generation integer;
  v_groups jsonb;
  v_wraps jsonb;
  v_pending jsonb;
BEGIN
  v_actor := public.current_user_id();

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', g.id,
        'currentEpoch', g.current_epoch,
        'rotationRequiredAt', g.rotation_required_at
      ) ORDER BY g.id
    ),
    '[]'::jsonb
  )
  INTO v_groups
  FROM public.groups g
  JOIN public.group_members gm
    ON gm.group_id = g.id AND gm.user_id = v_actor AND gm.status IN ('invited', 'accepted')
  WHERE g.current_epoch IS NOT NULL;

  SELECT ak.generation INTO v_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF v_generation IS NULL THEN
    v_wraps := '[]'::jsonb;
  ELSE
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'groupId', kw.group_id,
          'epoch', kw.epoch,
          'sealed', '\x' || encode(kw.sealed, 'hex')
        ) ORDER BY kw.group_id, kw.epoch
      ),
      '[]'::jsonb
    )
    INTO v_wraps
    FROM public.keyring_wraps kw
    JOIN public.groups g ON g.id = kw.group_id
    JOIN public.group_members gm
      ON gm.group_id = kw.group_id AND gm.user_id = v_actor AND gm.status IN ('invited', 'accepted')
    WHERE kw.recipient_id = v_actor AND kw.recipient_generation = v_generation;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', gm.group_id,
        'userId', gm.user_id,
        'generation', ak.generation
      ) ORDER BY gm.group_id, gm.user_id
    ),
    '[]'::jsonb
  )
  INTO v_pending
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id
  JOIN public.account_keys ak
    ON ak.user_id = gm.user_id
   AND ak.superseded_at IS NULL
  WHERE g.current_epoch IS NOT NULL
    AND gm.status IN ('invited', 'accepted')
    AND gm.user_id <> v_actor
    AND EXISTS (
      SELECT 1 FROM public.group_members mine
      WHERE mine.group_id = gm.group_id
        AND mine.user_id = v_actor
        AND mine.status = 'accepted'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.keyring_wraps kw
      WHERE kw.group_id = gm.group_id
        AND kw.epoch = g.current_epoch
        AND kw.recipient_id = gm.user_id
        AND kw.recipient_generation = ak.generation
    );

  RETURN jsonb_build_object(
    'groups', v_groups,
    'wraps', v_wraps,
    'pending', v_pending
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_keyring_state() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_keyring_state() TO authenticated;
