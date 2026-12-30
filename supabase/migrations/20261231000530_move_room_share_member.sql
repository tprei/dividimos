CREATE FUNCTION public.move_assignment_room_share_member(p_room_id uuid, p_member_token text, p_from_item_id uuid, p_to_item_id uuid, p_participant_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := auth.uid();
  v_room public.assignment_rooms%ROWTYPE;
  v_self_participant_id uuid;
  v_member_digest bytea;
  v_is_host boolean := false;
  v_units integer;
  v_shared_units integer;
  v_on_old boolean;
  v_on_new boolean;
BEGIN
  IF p_room_id IS NULL OR p_from_item_id IS NULL OR p_to_item_id IS NULL
     OR p_participant_id IS NULL OR p_from_item_id = p_to_item_id
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF p_member_token IS NOT NULL
     AND p_member_token !~ '^armm1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  IF p_member_token IS NULL THEN
    IF v_actor IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
    END IF;
    IF v_actor <> v_room.host_user_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
    END IF;
    v_is_host := true;
    SELECT id INTO v_self_participant_id
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id
      AND user_id = v_actor
      AND removed_at IS NULL
    FOR UPDATE;
  ELSE
    v_member_digest := extensions.digest(
      convert_to(p_member_token, 'UTF8'),
      'sha256'
    );
    SELECT m.participant_id INTO v_self_participant_id
    FROM guest_credentials.assignment_room_members m
    JOIN public.assignment_room_participants p
      ON p.room_id = m.room_id AND p.id = m.participant_id
    WHERE m.room_id = p_room_id
      AND m.token_digest = v_member_digest
      AND m.revoked_at IS NULL
      AND m.expires_at > clock_timestamp()
      AND p.removed_at IS NULL
    FOR UPDATE OF m, p;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;
  END IF;

  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;
  IF v_room.status = 'finalized'
     OR (v_room.status = 'closed' AND NOT v_is_host)
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;
  IF NOT v_is_host AND p_participant_id <> v_self_participant_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  SELECT count(*), count(*) FILTER (WHERE units.split_mode = 'shared')
  INTO v_units, v_shared_units
  FROM (
    SELECT i.split_mode
    FROM public.assignment_room_items i
    WHERE i.room_id = p_room_id AND i.id IN (p_from_item_id, p_to_item_id)
    ORDER BY i.id
    FOR UPDATE
  ) units;
  IF v_units <> 2 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'item_unavailable';
  END IF;
  IF v_shared_units <> 2 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  PERFORM 1
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id
    AND id = p_participant_id
    AND removed_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  SELECT COALESCE(bool_or(c.item_id = p_from_item_id), false),
         COALESCE(bool_or(c.item_id = p_to_item_id), false)
  INTO v_on_old, v_on_new
  FROM public.assignment_room_claims c
  WHERE c.room_id = p_room_id AND c.participant_id = p_participant_id;
  IF v_on_new AND NOT v_on_old THEN
    RETURN public.assignment_room_view(
      p_room_id,
      v_self_participant_id,
      v_is_host
    );
  END IF;
  -- Off the old unit by other means, so this request says nothing about the new one any more.
  IF NOT v_on_old THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;
  IF NOT v_on_new THEN
    IF EXISTS (
      SELECT 1
      FROM public.assignment_room_claims c
      WHERE c.room_id = p_room_id AND c.item_id = p_to_item_id
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'item_unavailable';
    END IF;
    INSERT INTO public.assignment_room_claims (
      room_id, item_id, participant_id, ticks
    ) VALUES (
      p_room_id, p_to_item_id, p_participant_id, 1
    );
  END IF;
  DELETE FROM public.assignment_room_claims
  WHERE room_id = p_room_id
    AND item_id = p_from_item_id
    AND participant_id = p_participant_id;
  PERFORM public.rebalance_assignment_room_shared_item(p_room_id, p_from_item_id);
  PERFORM public.rebalance_assignment_room_shared_item(p_room_id, p_to_item_id);

  IF NOT v_is_host THEN
    UPDATE public.assignment_room_participants
    SET done_at = NULL
    WHERE room_id = p_room_id AND id = v_self_participant_id;
  END IF;
  UPDATE public.assignment_room_items
  SET revision = revision + 1
  WHERE room_id = p_room_id AND id IN (p_from_item_id, p_to_item_id);
  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;
  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN public.assignment_room_view(
    p_room_id,
    v_self_participant_id,
    v_is_host
  );
END;
$_$;

ALTER FUNCTION public.move_assignment_room_share_member(uuid, text, uuid, uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.move_assignment_room_share_member(uuid, text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.move_assignment_room_share_member(uuid, text, uuid, uuid, uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.move_assignment_room_share_member(uuid, text, uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.move_assignment_room_share_member(uuid, text, uuid, uuid, uuid) TO service_role;
