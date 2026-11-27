-- Keyed room creation and key delivery. The host seals one random 32-byte
-- room key under its own self-data key (owner wrap) and, for a room targeted
-- at an existing group, under that group's current committed epoch (group
-- wrap). Both wraps are opaque to the server; only their shape and the epoch
-- they name are checked here. Structural room creation stays in
-- create_assignment_room, called exactly once per transaction.
CREATE FUNCTION public.create_keyed_assignment_room(
  p_room_id uuid,
  p_group_target jsonb,
  p_header jsonb,
  p_items jsonb,
  p_participants jsonb,
  p_join_token text,
  p_room_owner_key_ct bytea,
  p_group_room_key jsonb
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, guest_credentials, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_kind text;
  v_group_id uuid;
  v_current_epoch integer;
  v_rotation_required boolean;
  v_group_ct bytea;
  v_group_epoch integer;
  v_ct_text text;
  v_ct_bytes integer;
  v_view jsonb;
  v_owner_ct bytea;
  v_room_key_ct bytea;
  v_room_key_epoch integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_room_owner_key_ct IS NULL
     OR octet_length(p_room_owner_key_ct) NOT BETWEEN 1 AND 256 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_group_target IS NULL OR jsonb_typeof(p_group_target) <> 'object'
     OR jsonb_typeof(p_group_target->'kind') <> 'string' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_kind := p_group_target->>'kind';

  v_group_ct := NULL;
  v_group_epoch := NULL;
  IF p_group_room_key IS NOT NULL AND jsonb_typeof(p_group_room_key) <> 'null' THEN
    IF jsonb_typeof(p_group_room_key) <> 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(p_group_room_key)) <> 2
       OR NOT (p_group_room_key ?& ARRAY['epoch', 'ct'])
       OR jsonb_typeof(p_group_room_key->'epoch') <> 'number'
       OR (p_group_room_key->>'epoch') !~ '^[1-9][0-9]{0,8}$'
       OR jsonb_typeof(p_group_room_key->'ct') <> 'string' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_ct_text := p_group_room_key->>'ct';
    v_ct_bytes := (length(v_ct_text) - 2) / 2;
    IF v_ct_text !~ '^\\x[0-9a-f]+$'
       OR length(v_ct_text) % 2 <> 0
       OR v_ct_bytes NOT BETWEEN 1 AND 256 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_group_epoch := (p_group_room_key->>'epoch')::integer;
    v_group_ct := decode(substr(v_ct_text, 3), 'hex');
  END IF;

  IF v_kind = 'existing' THEN
    IF v_group_ct IS NULL
       OR jsonb_typeof(p_group_target->'groupId') <> 'string'
       OR (p_group_target->>'groupId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_group_id := (p_group_target->>'groupId')::uuid;

    -- Shared lock on the group row keeps this read ordered against rotation
    -- and membership writers, which take the group row before room locks.
    PERFORM 1 FROM public.groups WHERE id = v_group_id FOR SHARE;
    SELECT current_epoch, rotation_required_at IS NOT NULL
      INTO v_current_epoch, v_rotation_required
      FROM public.groups WHERE id = v_group_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_not_found';
    END IF;
    IF v_rotation_required THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
    END IF;
    IF v_current_epoch IS NULL OR v_current_epoch <> v_group_epoch THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
    END IF;
  ELSIF v_kind = 'new' THEN
    IF v_group_ct IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  ELSE
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_view := public.create_assignment_room(
    p_room_id, p_group_target, p_header, p_items, p_participants, p_join_token
  );

  UPDATE public.assignment_rooms
  SET room_owner_key_ct = p_room_owner_key_ct,
      room_key_ct = v_group_ct,
      room_key_epoch = v_group_epoch
  WHERE id = p_room_id
    AND room_owner_key_ct IS NULL
    AND room_key_ct IS NULL;
  IF NOT FOUND THEN
    SELECT room_owner_key_ct, room_key_ct, room_key_epoch
      INTO v_owner_ct, v_room_key_ct, v_room_key_epoch
      FROM public.assignment_rooms WHERE id = p_room_id;
    IF v_owner_ct IS DISTINCT FROM p_room_owner_key_ct
       OR v_room_key_ct IS DISTINCT FROM v_group_ct
       OR v_room_key_epoch IS DISTINCT FROM v_group_epoch THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  END IF;
  RETURN v_view;
EXCEPTION
  WHEN numeric_value_out_of_range OR invalid_text_representation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
END;
$$;

-- Hosts read their owner wrap; accepted members of the room's existing-group
-- target read the group wrap under the same entry rules that admit them to
-- the room. Removed and blocked callers are denied; anonymous journeys carry
-- the room key in the link fragment instead of calling this function.
CREATE FUNCTION public.get_assignment_room_key(p_room_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_room public.assignment_rooms%ROWTYPE;
  v_group_id uuid;
BEGIN
  IF p_room_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;

  IF v_actor = v_room.host_user_id THEN
    IF v_room.room_owner_key_ct IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    RETURN jsonb_build_object(
      'kind', 'owner',
      'ct', '\x' || encode(v_room.room_owner_key_ct, 'hex')
    );
  END IF;

  IF v_room.group_target->>'kind' IS DISTINCT FROM 'existing' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
  v_group_id := (v_room.group_target->>'groupId')::uuid;
  IF NOT public.is_member(v_group_id, v_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.assignment_room_participants p
    WHERE p.room_id = p_room_id AND p.user_id = v_actor AND p.removed_at IS NULL
  ) THEN
    IF EXISTS (
      SELECT 1 FROM public.assignment_room_participants p
      WHERE p.room_id = p_room_id AND p.user_id = v_actor
    ) OR EXISTS (
      SELECT 1 FROM public.user_blocks b
      WHERE (b.blocker_id = v_actor AND b.blocked_id = v_room.host_user_id)
         OR (b.blocker_id = v_room.host_user_id AND b.blocked_id = v_actor)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
    END IF;
    IF v_room.status <> 'open' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
    END IF;
  END IF;

  IF v_room.room_key_ct IS NULL OR v_room.room_key_epoch IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  RETURN jsonb_build_object(
    'kind', 'group',
    'groupId', v_group_id,
    'epoch', v_room.room_key_epoch,
    'ct', '\x' || encode(v_room.room_key_ct, 'hex')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_keyed_assignment_room(uuid, jsonb, jsonb, jsonb, jsonb, text, bytea, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_keyed_assignment_room(uuid, jsonb, jsonb, jsonb, jsonb, text, bytea, jsonb)
  TO authenticated;

REVOKE ALL ON FUNCTION public.get_assignment_room_key(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_assignment_room_key(uuid)
  TO authenticated;
