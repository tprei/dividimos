CREATE OR REPLACE FUNCTION public.rebalance_assignment_room_shared_item(p_room_id uuid, p_item_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
BEGIN
  UPDATE public.assignment_room_claims c
  SET ticks = m.capacity / m.member_count
        + CASE WHEN m.member_index <= m.capacity % m.member_count THEN 1 ELSE 0 END
  FROM (
    SELECT c2.participant_id,
           i.quantity_milliunits::bigint * 120 AS capacity,
           pg_catalog.row_number() OVER (ORDER BY p.ordinal) AS member_index,
           pg_catalog.count(*) OVER () AS member_count
    FROM public.assignment_room_claims c2
    JOIN public.assignment_room_items i
      ON i.room_id = c2.room_id AND i.id = c2.item_id
    JOIN public.assignment_room_participants p
      ON p.room_id = c2.room_id AND p.id = c2.participant_id
    WHERE c2.room_id = p_room_id
      AND c2.item_id = p_item_id
      AND p.removed_at IS NULL
  ) AS m
  WHERE c.room_id = p_room_id
    AND c.item_id = p_item_id
    AND c.participant_id = m.participant_id;
END;
$_$;

ALTER FUNCTION public.rebalance_assignment_room_shared_item(p_room_id uuid, p_item_id uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.rebalance_assignment_room_shared_item(p_room_id uuid, p_item_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rebalance_assignment_room_shared_item(p_room_id uuid, p_item_id uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.sealed_assignment_room_snapshot(p_room_id uuid, p_self_participant_id uuid, p_host boolean) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_room public.assignment_rooms%ROWTYPE;
  v_is_host boolean;
  v_snapshot jsonb;
BEGIN
  IF p_self_participant_id IS NULL OR p_host IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;

  IF v_room.header_ct IS NULL OR v_room.summary_ct IS NULL
     OR (
       v_room.group_target <> '{"kind":"new"}'::jsonb
       AND (
         pg_catalog.jsonb_typeof(v_room.group_target->'kind') IS DISTINCT FROM 'string'
         OR v_room.group_target->>'kind' IS DISTINCT FROM 'existing'
         OR pg_catalog.jsonb_typeof(v_room.group_target->'groupId') IS DISTINCT FROM 'string'
         OR (v_room.group_target->>'groupId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
         OR (v_room.group_target - 'kind' - 'groupId') IS DISTINCT FROM '{}'::jsonb
       )
     )
     OR EXISTS (
       SELECT 1
       FROM public.assignment_room_items i
       WHERE i.room_id = p_room_id
         AND i.draft_ct IS NULL
     )
     OR EXISTS (
       SELECT 1
       FROM public.assignment_room_participants p
       WHERE p.room_id = p_room_id
         AND p.person_ct IS NULL
         AND p.identity_erased_at IS NULL
     )
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  v_is_host := p_host IS TRUE;

  v_snapshot := jsonb_build_object(
    'id', v_room.id,
    'revision', v_room.revision,
    'status', v_room.status,
    'headerCt', E'\\x' || pg_catalog.encode(v_room.header_ct, 'hex'),
    'summaryCt', E'\\x' || pg_catalog.encode(v_room.summary_ct, 'hex'),
    'selfParticipantId', p_self_participant_id,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id,
        'ordinal', i.ordinal,
        'revision', i.revision,
        'quantityMilliunits', i.quantity_milliunits,
        'splitMode', i.split_mode,
        'ct', E'\\x' || pg_catalog.encode(i.draft_ct, 'hex')
      ) ORDER BY i.ordinal)
      FROM public.assignment_room_items i
      WHERE i.room_id = p_room_id
    ), '[]'::jsonb),
    'participants', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'ordinal', p.ordinal,
        'isGuest', p.user_id IS NULL OR (v_is_host AND EXISTS (
          SELECT 1
          FROM public.user_blocks b
          WHERE (b.blocker_id = p.user_id AND b.blocked_id = v_room.host_user_id)
             OR (b.blocker_id = v_room.host_user_id AND b.blocked_id = p.user_id)
        )),
        'removed', p.removed_at IS NOT NULL,
        'erased', p.identity_erased_at IS NOT NULL,
        'done', p.done_at IS NOT NULL,
        'personCt', E'\\x' || pg_catalog.encode(p.person_ct, 'hex')
      ) ORDER BY p.ordinal)
      FROM public.assignment_room_participants p
      WHERE p.room_id = p_room_id
    ), '[]'::jsonb),
    'claims', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'itemId', c.item_id,
        'participantId', c.participant_id,
        'ticks', c.ticks
      ) ORDER BY i.ordinal, p.ordinal)
      FROM public.assignment_room_claims c
      JOIN public.assignment_room_items i
        ON i.room_id = c.room_id AND i.id = c.item_id
      JOIN public.assignment_room_participants p
        ON p.room_id = c.room_id AND p.id = c.participant_id
      WHERE c.room_id = p_room_id
    ), '[]'::jsonb),
    'topic', (
      SELECT a.broadcast_topic
      FROM guest_credentials.assignment_room_access a
      WHERE a.room_id = p_room_id
    )
  );

  IF NOT v_is_host THEN
    RETURN jsonb_build_object('role', 'participant', 'room', v_snapshot);
  END IF;

  RETURN jsonb_build_object(
    'role', 'host',
    'room', v_snapshot,
    'groupTarget', CASE
      WHEN v_room.group_target->>'kind' = 'existing'
        THEN jsonb_build_object(
          'kind', 'existing',
          'groupId', (v_room.group_target->>'groupId')::uuid
        )
      ELSE jsonb_build_object('kind', 'new')
    END,
    'participantRefs', COALESCE((
      SELECT jsonb_agg(
        CASE
          WHEN p.user_id IS NOT NULL AND NOT EXISTS (
            SELECT 1
            FROM public.user_blocks b
            WHERE (b.blocker_id = p.user_id AND b.blocked_id = v_room.host_user_id)
               OR (b.blocker_id = v_room.host_user_id AND b.blocked_id = p.user_id)
          )
            THEN jsonb_build_object(
              'participantId', p.id,
              'kind', 'user',
              'id', p.user_id
            )
          ELSE jsonb_build_object(
            'participantId', p.id,
            'kind', 'guest',
            'id', p.ledger_guest_id
          )
        END
        ORDER BY p.ordinal
      )
      FROM public.assignment_room_participants p
      WHERE p.room_id = p_room_id
    ), '[]'::jsonb)
  );
END;
$_$;

REVOKE ALL ON FUNCTION public.sealed_assignment_room_snapshot(p_room_id uuid, p_self_participant_id uuid, p_host boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.create_assignment_room(p_room_id uuid, p_group_target jsonb, p_header_ct bytea, p_summary_ct bytea, p_items jsonb, p_participants jsonb, p_join_token text, p_room_owner_key_ct bytea, p_group_room_key jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := public.current_user_id();
  v_uuid_pattern CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  v_hex_pattern CONSTANT text := '^\\x([0-9a-f]{2})+$';
  v_group_id uuid;
  v_group_kind public.group_kind;
  v_current_epoch integer;
  v_rotation_required boolean;
  v_dm_user_a uuid;
  v_dm_user_b uuid;
  v_dm_peer uuid;
  v_group_epoch integer;
  v_group_ct bytea;
  v_join_digest bytea;
  v_existing public.assignment_rooms%ROWTYPE;
  v_replay boolean;
  v_entry jsonb;
  v_ct_text text;
  v_id uuid;
  v_user_id uuid;
  v_ordinal integer;
  v_item_ids uuid[] := ARRAY[]::uuid[];
  v_quantities integer[] := ARRAY[]::integer[];
  v_item_cts bytea[] := ARRAY[]::bytea[];
  v_item_split_modes text[] := ARRAY[]::text[];
  v_slot_ids uuid[] := ARRAY[]::uuid[];
  v_slot_users uuid[] := ARRAY[]::uuid[];
  v_person_cts bytea[] := ARRAY[]::bytea[];
BEGIN
  IF p_room_id IS NULL OR p_room_id::text !~ v_uuid_pattern
     OR p_join_token IS NULL OR p_join_token !~ '^armj1_[A-Za-z0-9_-]{43}$'
     OR p_header_ct IS NULL OR pg_catalog.octet_length(p_header_ct) NOT BETWEEN 29 AND 2048
     OR p_summary_ct IS NULL OR pg_catalog.octet_length(p_summary_ct) NOT BETWEEN 29 AND 2048
     OR p_room_owner_key_ct IS NULL OR pg_catalog.octet_length(p_room_owner_key_ct) NOT BETWEEN 1 AND 256
     OR pg_catalog.jsonb_typeof(p_group_target) IS DISTINCT FROM 'object'
     OR pg_catalog.jsonb_typeof(p_items) IS DISTINCT FROM 'array'
     OR pg_catalog.jsonb_typeof(p_participants) IS DISTINCT FROM 'array'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_group_target = '{"kind":"new"}'::jsonb THEN
    IF COALESCE(pg_catalog.jsonb_typeof(p_group_room_key), 'null') <> 'null' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  ELSE
    IF p_group_target->>'kind' IS DISTINCT FROM 'existing'
       OR pg_catalog.jsonb_typeof(p_group_target->'groupId') IS DISTINCT FROM 'string'
       OR (p_group_target->>'groupId') !~ v_uuid_pattern
       OR (p_group_target - ARRAY['kind', 'groupId']) <> '{}'::jsonb
       OR pg_catalog.jsonb_typeof(p_group_room_key) IS DISTINCT FROM 'object'
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    v_ct_text := p_group_room_key->>'ct';
    IF pg_catalog.jsonb_typeof(p_group_room_key->'epoch') IS DISTINCT FROM 'number'
       OR (p_group_room_key->>'epoch') !~ '^[1-9][0-9]{0,8}$'
       OR pg_catalog.jsonb_typeof(p_group_room_key->'ct') IS DISTINCT FROM 'string'
       OR pg_catalog.length(v_ct_text) NOT BETWEEN 4 AND 514
       OR v_ct_text !~ v_hex_pattern
       OR (p_group_room_key - ARRAY['epoch', 'ct']) <> '{}'::jsonb
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    v_group_id := (p_group_target->>'groupId')::uuid;
    v_group_epoch := (p_group_room_key->>'epoch')::integer;
    v_group_ct := pg_catalog.decode(pg_catalog.substr(v_ct_text, 3), 'hex');
  END IF;

  IF pg_catalog.jsonb_array_length(p_items) NOT BETWEEN 1 AND 100
     OR pg_catalog.jsonb_array_length(p_participants) NOT BETWEEN 1 AND 50
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  FOR v_ordinal IN 0..pg_catalog.jsonb_array_length(p_items) - 1 LOOP
    v_entry := p_items->v_ordinal;
    IF pg_catalog.jsonb_typeof(v_entry) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_ct_text := v_entry->>'ct';
    IF pg_catalog.jsonb_typeof(v_entry->'id') IS DISTINCT FROM 'string'
       OR (v_entry->>'id') !~ v_uuid_pattern
       OR pg_catalog.jsonb_typeof(v_entry->'ordinal') IS DISTINCT FROM 'number'
       OR v_entry->>'ordinal' IS DISTINCT FROM v_ordinal::text
       OR pg_catalog.jsonb_typeof(v_entry->'quantityMilliunits') IS DISTINCT FROM 'number'
       OR (v_entry->>'quantityMilliunits') !~ '^[1-9][0-9]{0,8}$'
       OR pg_catalog.jsonb_typeof(v_entry->'ct') IS DISTINCT FROM 'string'
       OR pg_catalog.length(v_ct_text) NOT BETWEEN 60 AND 4098
       OR v_ct_text !~ v_hex_pattern
       OR (v_entry ? 'splitMode' AND v_entry->'splitMode' NOT IN ('"per_unit"'::jsonb, '"shared"'::jsonb))
       OR (v_entry - ARRAY['id', 'ordinal', 'quantityMilliunits', 'ct', 'splitMode']) <> '{}'::jsonb
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_id := (v_entry->>'id')::uuid;
    IF v_id = ANY(v_item_ids) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_item_ids[v_ordinal + 1] := v_id;
    v_quantities[v_ordinal + 1] := (v_entry->>'quantityMilliunits')::integer;
    v_item_cts[v_ordinal + 1] := pg_catalog.decode(pg_catalog.substr(v_ct_text, 3), 'hex');
    v_item_split_modes[v_ordinal + 1] := COALESCE(v_entry->>'splitMode', 'per_unit');
  END LOOP;

  FOR v_ordinal IN 0..pg_catalog.jsonb_array_length(p_participants) - 1 LOOP
    v_entry := p_participants->v_ordinal;
    IF pg_catalog.jsonb_typeof(v_entry) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_ct_text := v_entry->>'ct';
    IF pg_catalog.jsonb_typeof(v_entry->'id') IS DISTINCT FROM 'string'
       OR (v_entry->>'id') !~ v_uuid_pattern
       OR NOT (v_entry ? 'userId')
       OR pg_catalog.jsonb_typeof(v_entry->'userId') NOT IN ('string', 'null')
       OR (v_entry->>'userId') !~ v_uuid_pattern
       OR pg_catalog.jsonb_typeof(v_entry->'ct') IS DISTINCT FROM 'string'
       OR pg_catalog.length(v_ct_text) NOT BETWEEN 60 AND 4098
       OR v_ct_text !~ v_hex_pattern
       OR (v_entry - ARRAY['id', 'userId', 'ct']) <> '{}'::jsonb
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_id := (v_entry->>'id')::uuid;
    v_user_id := (v_entry->>'userId')::uuid;
    IF v_id = ANY(v_slot_ids)
       OR (v_ordinal = 0 AND v_user_id IS DISTINCT FROM v_actor)
       OR (v_user_id IS NOT NULL AND v_user_id = ANY(v_slot_users))
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_slot_ids[v_ordinal + 1] := v_id;
    v_slot_users[v_ordinal + 1] := v_user_id;
    v_person_cts[v_ordinal + 1] := pg_catalog.decode(pg_catalog.substr(v_ct_text, 3), 'hex');
  END LOOP;

  IF v_group_id IS NOT NULL THEN
    SELECT g.kind, g.current_epoch, g.rotation_required_at IS NOT NULL, g.dm_user_a, g.dm_user_b
      INTO v_group_kind, v_current_epoch, v_rotation_required, v_dm_user_a, v_dm_user_b
      FROM public.groups g WHERE g.id = v_group_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_not_found';
    END IF;
    PERFORM public.assert_member(v_group_id, v_actor);
    IF v_rotation_required THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
    END IF;
    IF v_current_epoch IS DISTINCT FROM v_group_epoch THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
    END IF;
    IF v_group_kind = 'dm' THEN
      IF v_actor IS DISTINCT FROM v_dm_user_a AND v_actor IS DISTINCT FROM v_dm_user_b THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_room_pair_only';
      END IF;
      IF pg_catalog.cardinality(v_slot_ids) <> 1 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      PERFORM public.assert_dm_open(v_group_id);
      v_dm_peer := CASE WHEN v_actor = v_dm_user_a THEN v_dm_user_b ELSE v_dm_user_a END;
    END IF;
  END IF;

  v_join_digest := extensions.digest(pg_catalog.convert_to(p_join_token, 'UTF8'), 'sha256');
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_room_id::text, 110001));
  SELECT * INTO v_existing FROM public.assignment_rooms WHERE id = p_room_id FOR UPDATE;
  v_replay := FOUND;
  IF v_replay AND (
       v_existing.host_user_id IS DISTINCT FROM v_actor
       OR v_existing.group_target IS DISTINCT FROM p_group_target
       OR v_existing.header_ct IS DISTINCT FROM p_header_ct
       OR v_existing.summary_ct IS DISTINCT FROM p_summary_ct
       OR v_existing.room_owner_key_ct IS DISTINCT FROM p_room_owner_key_ct
       OR v_existing.room_key_ct IS DISTINCT FROM v_group_ct
       OR v_existing.room_key_epoch IS DISTINCT FROM v_group_epoch
       OR NOT EXISTS (
         SELECT 1 FROM guest_credentials.assignment_room_access a
         WHERE a.room_id = p_room_id AND a.join_digest = v_join_digest
       )
     ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_dm_peer IS NOT NULL THEN
    PERFORM public.assert_user_contact_allowed(v_actor, v_dm_peer);
  END IF;
  FOREACH v_user_id IN ARRAY v_slot_users LOOP
    CONTINUE WHEN v_user_id IS NULL;
    IF v_user_id <> v_actor THEN
      PERFORM public.assert_user_contact_allowed(v_actor, v_user_id);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.users u WHERE u.id = v_user_id AND u.onboarded AND u.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
    END IF;
  END LOOP;

  IF v_replay THEN
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.generate_subscripts(v_item_ids, 1) AS requested(pos)
      FULL JOIN (
        SELECT i.id, i.ordinal, i.quantity_milliunits, i.draft_ct
        FROM public.assignment_room_items i WHERE i.room_id = p_room_id
      ) AS stored ON stored.ordinal = requested.pos - 1
      WHERE (stored.id, stored.quantity_milliunits, stored.draft_ct)
        IS DISTINCT FROM (v_item_ids[requested.pos], v_quantities[requested.pos], v_item_cts[requested.pos])
    ) OR EXISTS (
      SELECT 1
      FROM pg_catalog.generate_subscripts(v_slot_ids, 1) AS requested(pos)
      FULL JOIN (
        SELECT p.id, p.ordinal, p.user_id, p.person_ct, p.removed_at
        FROM public.assignment_room_participants p WHERE p.room_id = p_room_id
      ) AS stored ON stored.ordinal = requested.pos - 1
      WHERE (stored.id, stored.user_id, stored.person_ct)
        IS DISTINCT FROM (v_slot_ids[requested.pos], v_slot_users[requested.pos], v_person_cts[requested.pos])
        OR (stored.ordinal = 0 AND stored.removed_at IS NOT NULL)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_existing.status = 'cancelled' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
    END IF;
  ELSE
    INSERT INTO public.assignment_rooms (
      id, host_user_id, group_target, header_ct, summary_ct, room_owner_key_ct, room_key_epoch, room_key_ct
    ) VALUES (
      p_room_id, v_actor, p_group_target, p_header_ct, p_summary_ct, p_room_owner_key_ct, v_group_epoch, v_group_ct
    );
    INSERT INTO public.assignment_room_items (room_id, id, ordinal, quantity_milliunits, draft_ct, split_mode)
    SELECT p_room_id, v_item_ids[pos], pos - 1, v_quantities[pos], v_item_cts[pos], v_item_split_modes[pos]
    FROM pg_catalog.generate_subscripts(v_item_ids, 1) AS requested(pos);

    INSERT INTO public.assignment_room_participants (room_id, id, ordinal, user_id, person_ct)
    SELECT p_room_id, v_slot_ids[pos], pos - 1, v_slot_users[pos], v_person_cts[pos]
    FROM pg_catalog.generate_subscripts(v_slot_ids, 1) AS requested(pos);

    INSERT INTO guest_credentials.assignment_room_access (room_id, join_digest, join_expires_at, broadcast_topic)
    VALUES (
      p_room_id, v_join_digest, pg_catalog.now() + interval '7 days',
      'assignment:' || p_room_id::text || ':' || pg_catalog.rtrim(pg_catalog.translate(
        pg_catalog.encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'
      ), '=')
    );
  END IF;

  RETURN public.sealed_assignment_room_snapshot(p_room_id, v_slot_ids[1], true);
END;
$_$;

REVOKE ALL ON FUNCTION public.create_assignment_room(p_room_id uuid, p_group_target jsonb, p_header_ct bytea, p_summary_ct bytea, p_items jsonb, p_participants jsonb, p_join_token text, p_room_owner_key_ct bytea, p_group_room_key jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_assignment_room(p_room_id uuid, p_group_target jsonb, p_header_ct bytea, p_summary_ct bytea, p_items jsonb, p_participants jsonb, p_join_token text, p_room_owner_key_ct bytea, p_group_room_key jsonb) TO authenticated;
