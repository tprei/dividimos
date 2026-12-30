CREATE FUNCTION public.rotate_assignment_room_join(p_room_id uuid, p_join_token text, p_known_revision bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_access guest_credentials.assignment_room_access%ROWTYPE;
  v_join_digest bytea;
  v_host_participant_id uuid;
BEGIN
  v_actor := public.current_user_id();
  IF p_room_id IS NULL OR p_join_token IS NULL
     OR p_join_token !~ '^armj1_[A-Za-z0-9_-]{43}$'
     OR p_known_revision < 1
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_room_host';
  END IF;
  IF v_room.status <> 'open' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;

  SELECT * INTO v_access
  FROM guest_credentials.assignment_room_access
  WHERE room_id = p_room_id
  FOR UPDATE;
  v_join_digest := extensions.digest(convert_to(p_join_token, 'UTF8'), 'sha256');
  IF v_access.join_digest <> v_join_digest THEN
    -- Whoever sent this had not seen the current code, so it is an older request
    -- that arrived late. Installed apps send no revision and still replace it.
    IF p_known_revision < v_access.join_revision THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
    END IF;

    UPDATE guest_credentials.assignment_room_access
    SET join_digest = v_join_digest,
        join_expires_at = clock_timestamp() + interval '7 days',
        join_revision = v_room.revision + 1
    WHERE room_id = p_room_id;

    UPDATE public.assignment_rooms
    SET revision = revision + 1
    WHERE id = p_room_id;

    PERFORM public.broadcast_assignment_room(p_room_id);
  END IF;

  SELECT id INTO v_host_participant_id
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND user_id = v_actor AND removed_at IS NULL;
  RETURN public.assignment_room_view(p_room_id, v_host_participant_id, true);
END;
$_$;

ALTER FUNCTION public.rotate_assignment_room_join(uuid, text, bigint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rotate_assignment_room_join(uuid, text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rotate_assignment_room_join(uuid, text, bigint) FROM anon;
GRANT EXECUTE ON FUNCTION public.rotate_assignment_room_join(uuid, text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_assignment_room_join(uuid, text, bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.rotate_assignment_room_join(p_room_id uuid, p_join_token text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT public.rotate_assignment_room_join(p_room_id, p_join_token, NULL::bigint);
$$;

ALTER FUNCTION public.rotate_assignment_room_join(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.rotate_assignment_room_join(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rotate_assignment_room_join(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.rotate_assignment_room_join(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_assignment_room_join(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.remove_assignment_room_participant(p_room_id uuid, p_participant_id uuid, p_expected_revision bigint, p_join_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_access guest_credentials.assignment_room_access%ROWTYPE;
  v_host_participant_id uuid;
  v_old_topic text;
  v_new_topic text;
  v_shared_item_ids uuid[];
  v_item_id uuid;
BEGIN
  v_actor := public.current_user_id();
  IF p_room_id IS NULL OR p_participant_id IS NULL
     OR p_expected_revision IS NULL OR p_expected_revision < 1
     OR p_join_token IS NULL
     OR p_join_token !~ '^armj1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  IF v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  -- A closed room is still correctable by its host: the review screen needs a
  -- way out when someone's group permission changed after they joined.
  IF v_room.status NOT IN ('open', 'closed') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;
  IF v_room.revision <> p_expected_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  SELECT * INTO v_participant
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND id = p_participant_id
  FOR UPDATE;
  IF NOT FOUND OR v_participant.removed_at IS NOT NULL OR v_participant.ordinal = 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_access
  FROM guest_credentials.assignment_room_access
  WHERE room_id = p_room_id
  FOR UPDATE;
  v_old_topic := v_access.broadcast_topic;

  UPDATE public.assignment_room_participants
  SET removed_at = clock_timestamp()
  WHERE room_id = p_room_id AND id = p_participant_id;
  SELECT ARRAY(
    SELECT i.id
    FROM public.assignment_room_items i
    JOIN public.assignment_room_claims c ON c.room_id = i.room_id AND c.item_id = i.id
    WHERE i.room_id = p_room_id
      AND c.participant_id = p_participant_id
      AND i.split_mode = 'shared'
    ORDER BY i.id
    FOR UPDATE OF i
  ) INTO v_shared_item_ids;
  DELETE FROM public.assignment_room_claims
  WHERE room_id = p_room_id AND participant_id = p_participant_id;
  UPDATE public.assignment_room_items
  SET revision = revision + 1
  WHERE room_id = p_room_id AND id = ANY(v_shared_item_ids);
  FOREACH v_item_id IN ARRAY v_shared_item_ids LOOP
    PERFORM public.rebalance_assignment_room_shared_item(p_room_id, v_item_id);
  END LOOP;
  UPDATE guest_credentials.assignment_room_members
  SET revoked_at = clock_timestamp()
  WHERE room_id = p_room_id
    AND participant_id = p_participant_id
    AND revoked_at IS NULL;

  v_new_topic := 'assignment:' || p_room_id::text || ':' || rtrim(
    translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'),
    '='
  );
  UPDATE guest_credentials.assignment_room_access
  SET join_digest = extensions.digest(convert_to(p_join_token, 'UTF8'), 'sha256'),
      join_expires_at = clock_timestamp() + interval '7 days',
      join_revision = v_room.revision + 1,
      broadcast_topic = v_new_topic
  WHERE room_id = p_room_id;
  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;

  SELECT id INTO v_host_participant_id
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND user_id = v_actor AND removed_at IS NULL;
  PERFORM public.broadcast_assignment_room(p_room_id, 'access_changed', v_old_topic);
  RETURN public.assignment_room_view(p_room_id, v_host_participant_id, true);
END;
$_$;

ALTER FUNCTION public.remove_assignment_room_participant(uuid, uuid, bigint, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.remove_assignment_room_participant(uuid, uuid, bigint, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.remove_assignment_room_participant(uuid, uuid, bigint, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.remove_assignment_room_participant(uuid, uuid, bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_assignment_room_participant(uuid, uuid, bigint, text) TO service_role;
