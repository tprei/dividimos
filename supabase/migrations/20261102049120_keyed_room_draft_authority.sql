-- Private structural writer: no client role holds EXECUTE, so only SECURITY DEFINER callers reach it.
CREATE FUNCTION public.create_assignment_room_draft(p_room_id uuid, p_group_target jsonb, p_header jsonb, p_items jsonb, p_participants jsonb, p_join_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'guest_credentials', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid;
  v_receipt jsonb;
  v_group_target jsonb;
  v_group_id uuid;
  v_group_kind public.group_kind;
  v_participants jsonb := '[]'::jsonb;
  v_participant jsonb;
  v_participant_id uuid;
  v_user_id uuid;
  v_display_name text;
  v_profile_name text;
  v_host_participant_id uuid;
  v_index integer;
  v_join_digest bytea;
  v_topic text;
  v_existing public.assignment_rooms%ROWTYPE;
  v_stored_items jsonb;
  v_stored_participants jsonb;
BEGIN
  v_actor := public.current_user_id();
  IF p_room_id IS NULL OR p_join_token IS NULL
     OR p_join_token !~ '^armj1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_join_digest := extensions.digest(convert_to(p_join_token, 'UTF8'), 'sha256');
  PERFORM pg_advisory_xact_lock(hashtextextended(p_room_id::text, 110001));
  v_receipt := public.validate_assignment_room_receipt(p_header, p_items);

  IF p_group_target IS NULL OR jsonb_typeof(p_group_target) <> 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p_group_target)) <> 2
     OR jsonb_typeof(p_group_target->'kind') <> 'string'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_group_target->>'kind' = 'existing' THEN
    IF NOT (p_group_target ? 'groupId') OR jsonb_typeof(p_group_target->'groupId') <> 'string'
       OR (p_group_target->>'groupId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_group_id := (p_group_target->>'groupId')::uuid;
    SELECT kind INTO v_group_kind FROM public.groups WHERE id = v_group_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_not_found';
    END IF;
    PERFORM public.assert_member(v_group_id, v_actor);
    v_group_target := jsonb_build_object('kind', 'existing', 'groupId', v_group_id);
  ELSIF p_group_target->>'kind' = 'new' THEN
    IF NOT (p_group_target ? 'name') OR jsonb_typeof(p_group_target->'name') <> 'string'
       OR length(btrim(p_group_target->>'name')) NOT BETWEEN 1 AND 80
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_group_target := jsonb_build_object('kind', 'new', 'name', btrim(p_group_target->>'name'));
  ELSE
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_participants IS NULL OR jsonb_typeof(p_participants) <> 'array'
     OR jsonb_array_length(p_participants) NOT BETWEEN 1 AND 50
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_group_kind = 'dm' AND jsonb_array_length(p_participants) <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  FOR v_index IN 0..jsonb_array_length(p_participants) - 1 LOOP
    v_participant := p_participants->v_index;
    IF v_participant IS NULL OR jsonb_typeof(v_participant) <> 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(v_participant)) <> 3
       OR NOT (v_participant ?& ARRAY['id', 'displayName', 'userId'])
       OR jsonb_typeof(v_participant->'id') <> 'string'
       OR (v_participant->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       OR jsonb_typeof(v_participant->'displayName') <> 'string'
       OR length(btrim(v_participant->>'displayName')) NOT BETWEEN 1 AND 80
       OR jsonb_typeof(v_participant->'userId') NOT IN ('string', 'null')
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    v_participant_id := (v_participant->>'id')::uuid;
    v_display_name := btrim(v_participant->>'displayName');
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_participants) p
      WHERE p->>'id' = v_participant_id::text
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    IF jsonb_typeof(v_participant->'userId') = 'string' THEN
      IF (v_participant->>'userId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      v_user_id := (v_participant->>'userId')::uuid;
      IF EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_participants) p
        WHERE p->>'userId' = v_user_id::text
      ) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      SELECT name INTO v_profile_name FROM public.users WHERE id = v_user_id AND onboarded;
      IF NOT FOUND OR v_display_name <> v_profile_name THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
      END IF;
      PERFORM public.assert_user_contact_allowed(v_actor, v_user_id);
    ELSE
      v_user_id := NULL;
    END IF;

    IF v_index = 0 THEN
      IF v_user_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      v_host_participant_id := v_participant_id;
    ELSIF v_user_id = v_actor THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    v_participants := v_participants || jsonb_build_array(jsonb_build_object(
      'id', v_participant_id,
      'displayName', v_display_name,
      'userId', v_user_id
    ));
  END LOOP;

  SELECT * INTO v_existing FROM public.assignment_rooms WHERE id = p_room_id FOR UPDATE;
  IF FOUND THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'description', description,
      'quantityMilliunits', quantity_milliunits,
      'unitPriceCents', unit_price_cents,
      'totalPriceCents', total_price_cents
    ) || CASE WHEN icon IS NULL
          THEN '{}'::jsonb
          ELSE jsonb_build_object('icon', icon)
        END
    ORDER BY ordinal), '[]'::jsonb)
    INTO v_stored_items FROM public.assignment_room_items WHERE room_id = p_room_id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', id,
      'displayName', display_name,
      'userId', user_id
    ) ORDER BY ordinal), '[]'::jsonb)
    INTO v_stored_participants FROM public.assignment_room_participants WHERE room_id = p_room_id;

    IF v_existing.host_user_id IS DISTINCT FROM v_actor
       OR v_existing.group_target IS DISTINCT FROM v_group_target
       OR v_existing.header IS DISTINCT FROM v_receipt->'header'
       OR v_stored_items IS DISTINCT FROM v_receipt->'items'
       OR v_stored_participants IS DISTINCT FROM v_participants
       OR NOT EXISTS (
         SELECT 1 FROM guest_credentials.assignment_room_access a
         WHERE a.room_id = p_room_id AND a.join_digest = v_join_digest
       )
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    RETURN public.assignment_room_view(p_room_id, v_host_participant_id, true);
  END IF;

  INSERT INTO public.assignment_rooms (id, host_user_id, group_target, header)
  VALUES (p_room_id, v_actor, v_group_target, v_receipt->'header');

  INSERT INTO public.assignment_room_items (
    room_id, id, ordinal, description, quantity_milliunits, unit_price_cents, total_price_cents, icon
  )
  SELECT p_room_id, gen_random_uuid(), ordinality - 1,
         item->>'description',
         (item->>'quantityMilliunits')::integer,
         (item->>'unitPriceCents')::integer,
         (item->>'totalPriceCents')::integer,
         item->>'icon'
  FROM jsonb_array_elements(v_receipt->'items') WITH ORDINALITY AS rows(item, ordinality);

  INSERT INTO public.assignment_room_participants (room_id, id, ordinal, display_name, user_id)
  SELECT p_room_id,
         (participant->>'id')::uuid,
         ordinality - 1,
         participant->>'displayName',
         CASE WHEN jsonb_typeof(participant->'userId') = 'string'
              THEN (participant->>'userId')::uuid ELSE NULL END
  FROM jsonb_array_elements(v_participants) WITH ORDINALITY AS rows(participant, ordinality);

  v_topic := 'assignment-room:' || rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  INSERT INTO guest_credentials.assignment_room_access (room_id, join_digest, join_expires_at, broadcast_topic)
  VALUES (p_room_id, v_join_digest, now() + interval '7 days', v_topic);

  RETURN public.assignment_room_view(p_room_id, v_host_participant_id, true);
EXCEPTION
  WHEN numeric_value_out_of_range OR invalid_text_representation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
END;
$function$;

REVOKE ALL ON FUNCTION public.create_assignment_room_draft(uuid, jsonb, jsonb, jsonb, jsonb, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Keyed room creation and key delivery. The host seals one random 32-byte
-- room key under its own self-data key (owner wrap) and, for a room targeted
-- at an existing group, under that group's current committed epoch (group
-- wrap). Both wraps are opaque to the server; only their shape and the epoch
-- they name are checked here. Structural room creation stays in
-- create_assignment_room_draft, called exactly once per transaction.
CREATE OR REPLACE FUNCTION public.create_keyed_assignment_room(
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

  v_view := public.create_assignment_room_draft(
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

REVOKE ALL ON FUNCTION public.create_keyed_assignment_room(uuid, jsonb, jsonb, jsonb, jsonb, text, bytea, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_keyed_assignment_room(uuid, jsonb, jsonb, jsonb, jsonb, text, bytea, jsonb)
  TO authenticated;

-- Same lock order as finalize_assignment_room: room finalize lock, then group, then room row.
CREATE OR REPLACE FUNCTION public.append_room_expense_version(p_room_id uuid, p_version jsonb, p_room_bill_ct bytea)
RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_l record;
  v_ack jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.assignment_rooms WHERE id = p_room_id AND host_user_id = v_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assignment-room-finalize:' || p_room_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.assignment_rooms WHERE id = p_room_id AND host_user_id = v_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  SELECT * INTO v_l FROM public.room_ledger_version_fields(p_version, ARRAY['p_expected_version_no']);
  v_ack := public.append_ledger_expense_version(
    v_l.group_id, v_l.expense_id, v_l.version_no, v_l.epoch, v_l.author_generation, v_l.schema_version,
    v_l.lifecycle, v_l.participant_user_ids, v_l.money_ct, v_l.content_ct, v_l.prev_hash, v_l.signature,
    v_l.version_hash, v_l.guest_ids, NULL, v_l.expected_version_no, NULL, p_room_id, p_room_bill_ct);
  IF v_ack->>'eventId' IS NOT NULL THEN
    UPDATE public.assignment_rooms SET revision = revision + 1 WHERE id = p_room_id;
    PERFORM public.broadcast_assignment_room(p_room_id);
  END IF;
  RETURN v_ack;
END;
$$;

REVOKE ALL ON FUNCTION public.append_room_expense_version(uuid, jsonb, bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_room_expense_version(uuid, jsonb, bytea) TO authenticated;
