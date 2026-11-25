-- Finalizing a room into a keyringed group invites every account joiner who
-- is not in the group yet, and an invitation into a keyringed group carries
-- that invitee's wraps for every live epoch. The host's client supplies them
-- in p_wraps; each invitee receives the subset addressed to them and
-- invite_member applies its usual completeness rule. Wraps addressed to
-- someone this call does not invite are ignored, because the host cannot see
-- whether a joiner blocked them.

CREATE FUNCTION public.finalize_assignment_room(
  p_room_id uuid,
  p_expected_revision bigint,
  p_payload jsonb,
  p_wraps jsonb
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, guest_credentials, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_preview public.assignment_rooms%ROWTYPE;
  v_room public.assignment_rooms%ROWTYPE;
  v_group_id uuid;
  v_group_result jsonb;
  v_host_participant_id uuid;
  v_participant_user_id uuid;
  v_subtotal bigint;
  v_service_fee bigint;
  v_total bigint;
  v_validated_payload jsonb;
  v_expected_payload jsonb;
  v_ack jsonb;
  v_expense_id uuid;
  v_existing_client_expense uuid;
  v_existing_group_id uuid;
  v_existing_status public.expense_status;
  v_existing_version integer;
  v_ledger_version bigint;
BEGIN
  v_actor := public.current_user_id();
  IF p_room_id IS NULL OR p_expected_revision IS NULL
     OR p_expected_revision < 1 OR p_payload IS NULL
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF p_wraps IS NOT NULL AND jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_preview
  FROM public.assignment_rooms
  WHERE id = p_room_id;
  IF NOT FOUND OR v_preview.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;

  PERFORM public.lock_receipt_key(v_actor, NULL);
  PERFORM pg_advisory_xact_lock(
    hashtextextended('assignment-room-finalize:' || p_room_id::text, 0)
  );

  SELECT * INTO v_preview
  FROM public.assignment_rooms
  WHERE id = p_room_id;
  IF NOT FOUND OR v_preview.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;

  IF v_preview.status = 'finalized' THEN
    SELECT e.group_id INTO v_group_id
    FROM public.expenses e
    WHERE e.id = v_preview.expense_id
      AND e.client_id = p_room_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
    END IF;
  ELSIF v_preview.group_target->>'kind' = 'existing' THEN
    v_group_id := (v_preview.group_target->>'groupId')::uuid;
  ELSE
    v_group_result := public.create_group(
      v_preview.group_target->>'name',
      ARRAY[]::uuid[]
    );
    v_group_id := (v_group_result->>'groupId')::uuid;
  END IF;

  PERFORM public.lock_group(v_group_id);
  PERFORM public.assert_member(v_group_id, v_actor);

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
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;

  IF v_room.status = 'finalized' THEN
    SELECT e.id, e.group_id, e.status, e.current_version_no, g.ledger_version
    INTO v_expense_id, v_existing_group_id, v_existing_status,
         v_existing_version, v_ledger_version
    FROM public.expenses e
    JOIN public.groups g ON g.id = e.group_id
    WHERE e.id = v_room.expense_id
      AND e.client_id = p_room_id
      AND e.group_id = v_group_id;
    IF NOT FOUND OR v_existing_status = 'deleted' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
    END IF;
    v_ack := jsonb_build_object(
      'expenseId', v_expense_id,
      'groupId', v_group_id,
      'versionNo', v_existing_version,
      'ledgerVersion', v_ledger_version,
      'eventId', NULL
    );
    RETURN jsonb_build_object(
      'room', public.assignment_room_view(
        p_room_id, v_host_participant_id, true
      ),
      'ack', v_ack
    );
  END IF;
  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;
  IF v_room.status <> 'closed' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_incomplete';
  END IF;
  IF v_room.revision <> p_expected_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.assignment_room_items i
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(c.ticks), 0) AS claimed_ticks
      FROM public.assignment_room_claims c
      JOIN public.assignment_room_participants p
        ON p.room_id = c.room_id AND p.id = c.participant_id
      WHERE c.room_id = i.room_id
        AND c.item_id = i.id
        AND p.removed_at IS NULL
    ) claims ON true
    WHERE i.room_id = p_room_id
      AND claims.claimed_ticks <> i.quantity_milliunits::bigint * 120
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_incomplete';
  END IF;

  SELECT id INTO v_existing_client_expense
  FROM public.expenses
  WHERE client_id = p_room_id;
  IF FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  SELECT sum(total_price_cents)::bigint INTO v_subtotal
  FROM public.assignment_room_items
  WHERE room_id = p_room_id;
  v_service_fee := floor((v_subtotal::numeric
    * (v_room.header->>'serviceFeeBasisPoints')::integer + 5000) / 10000);
  v_total := v_subtotal + v_service_fee
    + (v_room.header->>'fixedFeeCents')::integer;

  v_validated_payload := public.validate_expense_payload(
    p_payload,
    'itemized',
    v_total::integer,
    (v_room.header->>'serviceFeeBasisPoints')::integer,
    (v_room.header->>'fixedFeeCents')::integer
  );

  -- Everyone who joined with an account keeps their ledger identity, so each
  -- one needs a group invitation before `assignment_room_expense_payload`
  -- classifies them as a user rather than a guest. `invite_member` owns the
  -- membership, exclusion, wrap and event rules, and the group lock is
  -- already held.
  FOR v_participant_user_id IN
    SELECT DISTINCT p.user_id
    FROM public.assignment_room_participants p
    WHERE p.room_id = p_room_id
      AND p.removed_at IS NULL
      AND p.user_id IS NOT NULL
    ORDER BY p.user_id
  LOOP
    IF NOT public.is_member_or_invited(v_group_id, v_participant_user_id)
       AND NOT EXISTS (
         SELECT 1 FROM public.user_blocks b
         WHERE (b.blocker_id = v_actor AND b.blocked_id = v_participant_user_id)
            OR (b.blocker_id = v_participant_user_id AND b.blocked_id = v_actor)
       ) THEN
      PERFORM public.invite_member(
        v_group_id,
        v_participant_user_id,
        (
          SELECT jsonb_agg(w.value ORDER BY w.ordinality)
          FROM jsonb_array_elements(COALESCE(p_wraps, '[]'::jsonb)) WITH ORDINALITY AS w(value, ordinality)
          WHERE w.value->>'recipientId' = v_participant_user_id::text
        )
      );
    END IF;
  END LOOP;

  v_expected_payload := public.assignment_room_expense_payload(
    p_room_id,
    v_group_id,
    v_validated_payload->'payers'
  );
  IF v_validated_payload IS DISTINCT FROM v_expected_payload THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_payload';
  END IF;

  v_ack := public.create_expense(
    p_room_id,
    v_group_id,
    (v_room.header->>'occurredOn')::date,
    v_room.header->>'title',
    NULL,
    'itemized',
    v_total::integer,
    (v_room.header->>'serviceFeeBasisPoints')::integer,
    (v_room.header->>'fixedFeeCents')::integer,
    v_validated_payload,
    NULL
  );
  v_expense_id := (v_ack->>'expenseId')::uuid;

  UPDATE public.assignment_room_participants p
  SET expense_participant_index = indexed.participant_index
  FROM (
    SELECT id,
           (row_number() OVER (ORDER BY ordinal) - 1)::integer AS participant_index
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id AND removed_at IS NULL
  ) indexed
  WHERE p.room_id = p_room_id AND p.id = indexed.id;

  UPDATE public.assignment_rooms
  SET expense_id = v_expense_id,
      status = 'finalized',
      revision = revision + 1
  WHERE id = p_room_id;

  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN jsonb_build_object(
    'room', public.assignment_room_view(
      p_room_id, v_host_participant_id, true
    ),
    'ack', v_ack
  );
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_assignment_room(uuid, bigint, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_assignment_room(uuid, bigint, jsonb, jsonb)
  TO authenticated;
