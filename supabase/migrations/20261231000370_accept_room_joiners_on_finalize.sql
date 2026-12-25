CREATE OR REPLACE FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea" DEFAULT NULL::"bytea", "p_new_group_room_key" "jsonb" DEFAULT NULL::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := public.current_user_id();
  v_l record;
  v_keyring record;
  v_room public.assignment_rooms%ROWTYPE;
  v_status public.expense_status;
  v_group_id uuid;
  v_group_kind public.group_kind;
  v_bindings jsonb;
  v_guest_epoch integer;
  v_guest_ct bytea;
  v_room_key_epoch integer;
  v_room_key_ct bytea;
  v_user_id uuid;
  v_ack jsonb;
BEGIN
  SELECT * INTO v_l FROM public.room_ledger_version_fields(p_ledger, ARRAY['p_client_id', 'p_room_bill_ct']);
  IF p_expected_revision IS NULL
     OR v_l.version_no IS DISTINCT FROM 1
     OR v_l.expense_id IS DISTINCT FROM p_room_id
     OR v_l.client_id IS DISTINCT FROM p_room_id
     OR jsonb_typeof(p_bindings) IS DISTINCT FROM 'array'
     OR jsonb_typeof(COALESCE(p_invitee_wraps, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.assignment_rooms WHERE id = p_room_id AND host_user_id = v_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assignment-room-finalize:' || p_room_id::text, 0));
  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id;

  IF v_room.ledger_expense_id IS NOT NULL THEN
    SELECT e.status, jsonb_build_object(
             'expenseId', e.id, 'groupId', e.group_id, 'versionNo', 1, 'ledgerVersion', v.seq, 'eventId', NULL)
      INTO v_status, v_ack
    FROM public.ledger_expenses e
    JOIN public.ledger_expense_versions v ON v.expense_id = e.id AND v.version_no = 1
    WHERE e.id = v_room.ledger_expense_id;
    IF v_status = 'deleted' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'expense_deleted';
    END IF;
    RETURN jsonb_build_object(
      'room', public.sealed_assignment_room_snapshot(
        p_room_id,
        (SELECT p.id FROM public.assignment_room_participants p WHERE p.room_id = p_room_id AND p.ordinal = 0),
        true
      ),
      'ack', v_ack
    );
  END IF;

  IF v_room.group_target->>'kind' = 'existing' THEN
    v_group_id := (v_room.group_target->>'groupId')::uuid;
    IF COALESCE(jsonb_typeof(p_group_keyring), 'null') <> 'null'
       OR p_new_group_profile_ct IS NOT NULL
       OR COALESCE(jsonb_typeof(p_new_group_room_key), 'null') <> 'null'
       OR v_l.group_id IS DISTINCT FROM v_group_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    PERFORM public.lock_group(v_group_id);
    PERFORM public.assert_member(v_group_id, v_actor);
  ELSE
    IF NOT COALESCE(p_group_keyring ?& ARRAY['groupId', 'wraps', 'creatorGeneration', 'commitment', 'signature'], false)
       OR (SELECT count(*) FROM jsonb_object_keys(p_group_keyring)) <> 5 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    SELECT * INTO v_keyring FROM jsonb_to_record(p_group_keyring) AS k(
      "groupId" uuid, wraps jsonb, "creatorGeneration" integer, commitment bytea, signature bytea);
    v_group_id := v_keyring."groupId";
    IF v_l.group_id IS DISTINCT FROM v_group_id
       OR p_new_group_profile_ct IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF COALESCE(jsonb_typeof(p_new_group_room_key), 'null') <> 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(p_new_group_room_key)) <> 2
       OR NOT (p_new_group_room_key ?& ARRAY['epoch', 'ct'])
       OR jsonb_typeof(p_new_group_room_key->'epoch') <> 'number'
       OR (p_new_group_room_key->>'epoch') <> '1'
       OR jsonb_typeof(p_new_group_room_key->'ct') <> 'string'
       OR (p_new_group_room_key->>'ct') !~ '^\\x([0-9a-f]{2})+$' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    SELECT k.epoch, k.ct INTO v_room_key_epoch, v_room_key_ct
    FROM jsonb_to_record(p_new_group_room_key) AS k(epoch integer, ct bytea);
    IF octet_length(v_room_key_ct) > 256 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    PERFORM public.create_group(
      v_group_id, p_new_group_profile_ct, ARRAY[]::uuid[], v_keyring.wraps,
      v_keyring.commitment, v_keyring.signature, v_keyring."creatorGeneration");
    PERFORM public.lock_group(v_group_id);
  END IF;

  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND OR v_room.status <> 'closed' OR EXISTS (
    SELECT 1 FROM public.assignment_room_items i
    WHERE i.room_id = p_room_id
      AND i.quantity_milliunits::bigint * 120 <> (
        SELECT COALESCE(sum(c.ticks), 0)
        FROM public.assignment_room_claims c
        JOIN public.assignment_room_participants p ON p.room_id = c.room_id AND p.id = c.participant_id
        WHERE c.room_id = i.room_id AND c.item_id = i.id AND p.removed_at IS NULL)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = CASE v_room.status
      WHEN 'cancelled' THEN 'room_cancelled' WHEN 'finalized' THEN 'invalid_operation' ELSE 'room_incomplete' END;
  END IF;
  IF v_room.revision <> p_expected_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  -- The expected bindings follow the current routes; only guest ids come
  -- from the host, so any route change since preparation reads as stale.
  SELECT jsonb_agg(CASE
           WHEN public.room_participant_routes_to_account(p_room_id, p.user_id)
             THEN jsonb_build_object('roomParticipantId', p.id, 'kind', 'user', 'participantId', p.user_id)
           ELSE jsonb_build_object('roomParticipantId', p.id, 'kind', 'guest', 'participantId', (
             SELECT b->'participantId' FROM jsonb_array_elements(p_bindings) AS b
             WHERE b->>'roomParticipantId' = p.id::text LIMIT 1))
         END ORDER BY p.id)
    INTO v_bindings
  FROM public.assignment_room_participants p
  WHERE p.room_id = p_room_id AND p.removed_at IS NULL;
  IF p_bindings IS DISTINCT FROM v_bindings THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;
  IF v_l.participant_user_ids IS DISTINCT FROM ARRAY(
       SELECT (b->>'participantId')::uuid FROM jsonb_array_elements(v_bindings) AS b
       WHERE b->>'kind' = 'user' ORDER BY 1)
     OR v_l.guest_ids IS DISTINCT FROM ARRAY(
       SELECT (b->>'participantId')::uuid FROM jsonb_array_elements(v_bindings) AS b
       WHERE b->>'kind' = 'guest' ORDER BY 1) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF cardinality(v_l.guest_ids) = 0 THEN
    IF COALESCE(jsonb_typeof(p_guest_keyring), 'null') <> 'null' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  ELSE
    IF NOT COALESCE(p_guest_keyring ?& ARRAY['epoch', 'ct'], false)
       OR (SELECT count(*) FROM jsonb_object_keys(p_guest_keyring)) <> 2
       OR jsonb_typeof(p_guest_keyring->'epoch') <> 'number'
       OR (p_guest_keyring->>'ct') !~ '^\\x([0-9a-f]{2})+$' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    SELECT k.epoch, k.ct INTO v_guest_epoch, v_guest_ct FROM jsonb_to_record(p_guest_keyring) AS k(epoch integer, ct bytea);
    IF octet_length(v_guest_ct) > 65536 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_guest_epoch IS DISTINCT FROM (SELECT current_epoch FROM public.groups WHERE id = v_group_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
    END IF;
  END IF;

  SELECT kind INTO v_group_kind FROM public.groups WHERE id = v_group_id;
  FOR v_user_id IN
    SELECT (b->>'participantId')::uuid FROM jsonb_array_elements(v_bindings) AS b
    WHERE b->>'kind' = 'user' ORDER BY 1
  LOOP
    IF NOT public.is_member_or_invited(v_group_id, v_user_id) THEN
      PERFORM public.invite_member(v_group_id, v_user_id, (
        SELECT COALESCE(jsonb_agg(w.value ORDER BY w.ordinality), '[]'::jsonb)
        FROM jsonb_array_elements(COALESCE(p_invitee_wraps, '[]'::jsonb)) WITH ORDINALITY AS w(value, ordinality)
        WHERE w.value->>'recipientId' = v_user_id::text));
    END IF;

    IF v_group_kind = 'group' THEN
      UPDATE public.group_members gm
      SET status = 'accepted', accepted_at = now()
      WHERE gm.group_id = v_group_id AND gm.user_id = v_user_id AND gm.status = 'invited'
        AND EXISTS (
          SELECT 1
          FROM public.assignment_room_participants p
          JOIN guest_credentials.assignment_room_members m
            ON m.room_id = p.room_id AND m.participant_id = p.id
          WHERE p.room_id = p_room_id AND p.user_id = v_user_id AND p.removed_at IS NULL
        );
      IF FOUND THEN
        PERFORM public.emit_ledger_event(
          v_group_id, 'member_joined', v_user_id, p_subject_user_id => v_user_id, p_payload => '{}'::jsonb);
        PERFORM public.broadcast_user(v_user_id, v_group_id);
      END IF;
    END IF;
  END LOOP;

  v_ack := public.append_ledger_expense_version(
    v_l.group_id, v_l.expense_id, v_l.version_no, v_l.epoch, v_l.author_generation, v_l.schema_version,
    v_l.lifecycle, v_l.participant_user_ids, v_l.money_ct, v_l.content_ct, v_l.prev_hash, v_l.signature,
    v_l.version_hash, v_l.guest_ids, v_l.client_id, NULL, NULL, p_room_id, v_l.room_bill_ct);

  UPDATE public.assignment_rooms
  SET ledger_expense_id = p_room_id, status = 'finalized', revision = revision + 1,
      guest_keyring_ct = v_guest_ct, guest_keyring_epoch = v_guest_epoch,
      room_key_ct = COALESCE(v_room_key_ct, room_key_ct),
      room_key_epoch = COALESCE(v_room_key_epoch, room_key_epoch)
  WHERE id = p_room_id;
  UPDATE public.assignment_room_participants p
  SET ledger_guest_id = (b->>'participantId')::uuid
  FROM jsonb_array_elements(v_bindings) AS b
  WHERE p.room_id = p_room_id AND b->>'kind' = 'guest' AND p.id = (b->>'roomParticipantId')::uuid;

  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN jsonb_build_object(
    'room', public.sealed_assignment_room_snapshot(
      p_room_id,
      (SELECT p.id FROM public.assignment_room_participants p WHERE p.room_id = p_room_id AND p.ordinal = 0),
      true
    ),
    'ack', v_ack || jsonb_build_object('groupId', v_group_id)
  );
EXCEPTION
  WHEN data_exception THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
END;
$_$;

REVOKE ALL ON FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb") TO "authenticated";
