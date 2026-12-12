SET lock_timeout = '5s';

DROP TRIGGER normalize_assignment_room_topic ON guest_credentials.assignment_room_access;

-- supersedes: guest_credentials.normalize_assignment_room_topic() introduced 20260919110007
DROP FUNCTION guest_credentials.normalize_assignment_room_topic();

ALTER TABLE guest_credentials.assignment_room_access
  DROP CONSTRAINT assignment_room_access_broadcast_topic_check;

ALTER TABLE guest_credentials.assignment_room_access
  ADD CONSTRAINT assignment_room_access_broadcast_topic_check CHECK (
    broadcast_topic ~ ('^assignment:' || room_id::text || ':[A-Za-z0-9_-]{43}$')
  ) NOT VALID;

ALTER TABLE guest_credentials.assignment_room_access
  VALIDATE CONSTRAINT assignment_room_access_broadcast_topic_check;

CREATE OR REPLACE FUNCTION public.remove_assignment_room_participant(
  p_room_id uuid,
  p_participant_id uuid,
  p_expected_revision bigint,
  p_join_token text
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, guest_credentials, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_access guest_credentials.assignment_room_access%ROWTYPE;
  v_host_participant_id uuid;
  v_old_topic text;
  v_new_topic text;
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
  DELETE FROM public.assignment_room_claims
  WHERE room_id = p_room_id AND participant_id = p_participant_id;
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
$$;
