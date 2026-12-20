CREATE OR REPLACE FUNCTION public.split_assignment_room_leftovers(p_room_id uuid, p_items jsonb, p_participant_ids jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := auth.uid();
  v_room public.assignment_rooms%ROWTYPE;
  v_host_participant_id uuid;
  v_entry jsonb;
  v_index integer;
  v_seat integer;
  v_seat_count integer;
  v_item public.assignment_room_items%ROWTYPE;
  v_item_id uuid;
  v_item_ids uuid[] := ARRAY[]::uuid[];
  v_expected_revisions bigint[] := ARRAY[]::bigint[];
  v_participant_id uuid;
  v_participant_ids uuid[] := ARRAY[]::uuid[];
  v_seats uuid[];
  v_claimed bigint;
  v_leftover bigint;
  v_leftovers bigint[] := ARRAY[]::bigint[];
  v_shared boolean[] := ARRAY[]::boolean[];
  v_share_base bigint;
  v_share_extra bigint;
  v_share bigint;
BEGIN
  IF p_room_id IS NULL OR p_items IS NULL OR jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 100
     OR p_participant_ids IS NULL OR jsonb_typeof(p_participant_ids) <> 'array'
     OR jsonb_array_length(p_participant_ids) NOT BETWEEN 1 AND 50
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  FOR v_index IN 0..jsonb_array_length(p_items) - 1 LOOP
    v_entry := p_items -> v_index;
    IF jsonb_typeof(v_entry) IS DISTINCT FROM 'object'
       OR (v_entry - ARRAY['itemId', 'expectedItemRevision']) <> '{}'::jsonb
       OR jsonb_typeof(v_entry -> 'itemId') IS DISTINCT FROM 'string'
       OR COALESCE(v_entry ->> 'itemId', '')
          !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR jsonb_typeof(v_entry -> 'expectedItemRevision') IS DISTINCT FROM 'number'
       OR COALESCE(v_entry ->> 'expectedItemRevision', '') !~ '^[0-9]{1,18}$'
       OR (v_entry ->> 'expectedItemRevision')::bigint < 1
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_item_id := (v_entry ->> 'itemId')::uuid;
    IF v_item_id = ANY (v_item_ids) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_item_ids := array_append(v_item_ids, v_item_id);
    v_expected_revisions := array_append(
      v_expected_revisions,
      (v_entry ->> 'expectedItemRevision')::bigint
    );
  END LOOP;

  FOR v_index IN 0..jsonb_array_length(p_participant_ids) - 1 LOOP
    v_entry := p_participant_ids -> v_index;
    IF jsonb_typeof(v_entry) IS DISTINCT FROM 'string'
       OR COALESCE(v_entry #>> '{}', '')
          !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_participant_id := (v_entry #>> '{}')::uuid;
    IF v_participant_id = ANY (v_participant_ids) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_participant_ids := array_append(v_participant_ids, v_participant_id);
  END LOOP;

  IF v_actor IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND OR v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;

  SELECT id INTO v_host_participant_id
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id
    AND user_id = v_actor
    AND removed_at IS NULL
  FOR UPDATE;

  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;
  IF v_room.status = 'finalized' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;

  PERFORM 1
  FROM public.assignment_room_items
  WHERE room_id = p_room_id AND id = ANY (v_item_ids)
  ORDER BY id
  FOR UPDATE;
  IF (
    SELECT count(*)
    FROM public.assignment_room_items
    WHERE room_id = p_room_id AND id = ANY (v_item_ids)
  ) <> cardinality(v_item_ids)
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'item_unavailable';
  END IF;

  PERFORM 1
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id
    AND id = ANY (v_participant_ids)
    AND removed_at IS NULL
  ORDER BY id
  FOR UPDATE;
  SELECT array_agg(p.id ORDER BY p.ordinal, p.id) INTO v_seats
  FROM public.assignment_room_participants p
  WHERE p.room_id = p_room_id
    AND p.id = ANY (v_participant_ids)
    AND p.removed_at IS NULL;
  IF cardinality(v_seats) IS DISTINCT FROM cardinality(v_participant_ids) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
  v_seat_count := cardinality(v_seats);

  PERFORM 1
  FROM public.assignment_room_claims
  WHERE room_id = p_room_id AND item_id = ANY (v_item_ids)
  ORDER BY item_id, participant_id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_item_ids, v_expected_revisions) AS e(item_id, expected_revision)
    JOIN public.assignment_room_items i
      ON i.room_id = p_room_id AND i.id = e.item_id
    WHERE i.revision <> e.expected_revision
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  FOR v_index IN 1..cardinality(v_item_ids) LOOP
    SELECT * INTO v_item
    FROM public.assignment_room_items
    WHERE room_id = p_room_id AND id = v_item_ids[v_index];

    SELECT COALESCE(sum(c.ticks), 0) INTO v_claimed
    FROM public.assignment_room_claims c
    JOIN public.assignment_room_participants p
      ON p.room_id = c.room_id AND p.id = c.participant_id
    WHERE c.room_id = p_room_id
      AND c.item_id = v_item.id
      AND p.removed_at IS NULL;

    v_leftover := v_item.quantity_milliunits::bigint * 120 - v_claimed;
    IF v_leftover <= 0 OR (v_item.split_mode = 'shared' AND v_claimed > 0) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'item_unavailable';
    END IF;
    v_leftovers := array_append(v_leftovers, v_leftover);
    v_shared := array_append(v_shared, v_item.split_mode = 'shared');
  END LOOP;

  FOR v_index IN 1..cardinality(v_item_ids) LOOP
    v_item_id := v_item_ids[v_index];
    IF v_shared[v_index] THEN
      INSERT INTO public.assignment_room_claims (room_id, item_id, participant_id, ticks)
      SELECT p_room_id, v_item_id, seat.participant_id, 1
      FROM unnest(v_seats) AS seat(participant_id);
      PERFORM public.rebalance_assignment_room_shared_item(p_room_id, v_item_id);
    ELSE
      v_share_base := v_leftovers[v_index] / v_seat_count;
      v_share_extra := v_leftovers[v_index] % v_seat_count;
      FOR v_seat IN 1..v_seat_count LOOP
        v_share := v_share_base + CASE WHEN v_seat <= v_share_extra THEN 1 ELSE 0 END;
        IF v_share > 0 THEN
          INSERT INTO public.assignment_room_claims (room_id, item_id, participant_id, ticks)
          VALUES (p_room_id, v_item_id, v_seats[v_seat], v_share)
          ON CONFLICT (room_id, item_id, participant_id) DO UPDATE
          SET ticks = assignment_room_claims.ticks + EXCLUDED.ticks;
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  UPDATE public.assignment_room_items
  SET revision = revision + 1
  WHERE room_id = p_room_id AND id = ANY (v_item_ids);
  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;

  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN public.assignment_room_view(
    p_room_id,
    v_host_participant_id,
    true
  );
END;
$_$;

ALTER FUNCTION public.split_assignment_room_leftovers(p_room_id uuid, p_items jsonb, p_participant_ids jsonb) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.split_assignment_room_leftovers(p_room_id uuid, p_items jsonb, p_participant_ids jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.split_assignment_room_leftovers(p_room_id uuid, p_items jsonb, p_participant_ids jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.split_assignment_room_leftovers(p_room_id uuid, p_items jsonb, p_participant_ids jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_assignment_room_participant_done(p_room_id uuid, p_member_token text, p_done boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_room_status text;
  v_host_user_id uuid;
  v_self_participant_id uuid;
  v_self_user_id uuid;
  v_was_done boolean;
BEGIN
  IF p_room_id IS NULL OR p_done IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF p_member_token IS NULL
     OR p_member_token !~ '^armm1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT status, host_user_id INTO v_room_status, v_host_user_id
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT m.participant_id, p.user_id, p.done_at IS NOT NULL
  INTO v_self_participant_id, v_self_user_id, v_was_done
  FROM guest_credentials.assignment_room_members m
  JOIN public.assignment_room_participants p
    ON p.room_id = m.room_id AND p.id = m.participant_id
  WHERE m.room_id = p_room_id
    AND m.token_digest = extensions.digest(
      convert_to(p_member_token, 'UTF8'),
      'sha256'
    )
    AND m.revoked_at IS NULL
    AND m.expires_at > clock_timestamp()
    AND p.removed_at IS NULL
  FOR UPDATE OF m, p;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  IF v_room_status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;
  IF v_room_status IN ('closed', 'finalized') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;
  IF v_self_user_id IS NOT DISTINCT FROM v_host_user_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  IF v_was_done = p_done THEN
    RETURN public.assignment_room_view(
      p_room_id,
      v_self_participant_id,
      false
    );
  END IF;

  UPDATE public.assignment_room_participants
  SET done_at = CASE WHEN p_done THEN now() ELSE NULL END
  WHERE room_id = p_room_id AND id = v_self_participant_id;
  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;

  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN public.assignment_room_view(
    p_room_id,
    v_self_participant_id,
    false
  );
END;
$_$;

ALTER FUNCTION public.set_assignment_room_participant_done(p_room_id uuid, p_member_token text, p_done boolean) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.set_assignment_room_participant_done(p_room_id uuid, p_member_token text, p_done boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_assignment_room_participant_done(p_room_id uuid, p_member_token text, p_done boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_assignment_room_participant_done(p_room_id uuid, p_member_token text, p_done boolean) TO anon;
GRANT EXECUTE ON FUNCTION public.set_assignment_room_participant_done(p_room_id uuid, p_member_token text, p_done boolean) TO authenticated;
