SET lock_timeout = '5s';

CREATE FUNCTION public.get_assignment_room_ledger_completion(p_room_id uuid, p_member_token text DEFAULT NULL)
RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_view jsonb;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_expense public.ledger_expenses%ROWTYPE;
  v_head public.ledger_expense_versions%ROWTYPE;
  v_identity uuid;
  v_guest_open boolean;
  v_status public.member_status;
  v_excluded boolean;
  v_action jsonb := jsonb_build_object('kind', 'unavailable');
BEGIN
  v_view := public.get_assignment_room(p_room_id, p_member_token);
  SELECT * INTO v_participant FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND id = (v_view->'room'->>'selfParticipantId')::uuid;
  SELECT e.* INTO v_expense
  FROM public.assignment_rooms r
  JOIN public.ledger_expenses e ON e.id = r.ledger_expense_id
  WHERE r.id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_incomplete';
  END IF;
  SELECT * INTO v_head FROM public.ledger_expense_versions
  WHERE expense_id = v_expense.id AND version_no = v_expense.current_version_no;

  v_identity := COALESCE(v_participant.user_id, (
    SELECT g.claimed_by FROM public.ledger_guests g WHERE g.id = v_participant.ledger_guest_id));
  v_guest_open := v_participant.user_id IS NULL
    AND v_expense.status = 'active'
    AND v_participant.ledger_guest_id = ANY (v_head.guest_ids)
    AND EXISTS (
      SELECT 1 FROM public.ledger_guests g
      WHERE g.id = v_participant.ledger_guest_id AND g.claimed_by IS NULL
    );
  v_excluded := EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = v_expense.group_id AND user_id = v_actor
  );

  IF v_actor IS NULL THEN
    IF v_participant.user_id IS NOT NULL OR v_guest_open THEN
      v_action := jsonb_build_object('kind', 'sign_in');
    END IF;
  ELSIF v_actor = v_identity THEN
    SELECT status INTO v_status FROM public.group_members
    WHERE group_id = v_expense.group_id AND user_id = v_actor;
    IF v_status = 'accepted' OR (v_status = 'invited' AND v_expense.status = 'active' AND NOT v_excluded) THEN
      v_action := jsonb_build_object(
        'kind', CASE WHEN v_status = 'accepted' THEN 'view_expense' ELSE 'accept_invitation' END,
        'expenseId', v_expense.id,
        'groupId', v_expense.group_id
      );
    END IF;
  ELSIF v_guest_open
    AND NOT (v_actor = ANY (v_head.participant_user_ids))
    AND NOT v_excluded
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = v_expense.group_id AND (g.kind <> 'dm' OR v_actor IN (g.dm_user_a, g.dm_user_b))
    ) THEN
    v_action := jsonb_build_object('kind', 'claim_guest');
  END IF;

  RETURN jsonb_build_object(
    'roomId', p_room_id,
    'versionNo', v_head.version_no,
    'lifecycle', v_head.lifecycle,
    'billCt', '\x' || encode(v_head.room_bill_ct, 'hex'),
    'action', v_action
  );
END;
$$;

CREATE FUNCTION public.get_assignment_room_initial_bill(p_room_id uuid) RETURNS text
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group_id uuid;
  v_bill bytea;
BEGIN
  SELECT v.group_id, v.room_bill_ct INTO v_group_id, v_bill
  FROM public.assignment_rooms r
  JOIN public.ledger_expense_versions v
    ON v.expense_id = r.ledger_expense_id AND v.version_no = 1
  WHERE r.id = p_room_id AND r.host_user_id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  PERFORM public.assert_member(v_group_id, v_actor);
  RETURN '\x' || encode(v_bill, 'hex');
END;
$$;

CREATE OR REPLACE FUNCTION public.redeem_assignment_room_ledger_guest(p_room_id uuid, p_member_token text)
RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, guest_credentials, pg_temp
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_digest bytea;
  v_group_id uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_guest public.ledger_guests%ROWTYPE;
  v_ack jsonb;
  v_keyring jsonb;
BEGIN
  IF p_room_id IS NULL OR p_member_token IS NULL OR p_member_token !~ '^armm1_[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  v_digest := extensions.digest(convert_to(p_member_token, 'UTF8'), 'sha256');

  SELECT e.group_id INTO v_group_id
  FROM public.assignment_rooms r
  JOIN public.ledger_expenses e ON e.id = r.ledger_expense_id
  WHERE r.id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = CASE
      WHEN EXISTS (SELECT 1 FROM public.assignment_rooms WHERE id = p_room_id) THEN 'room_incomplete'
      ELSE 'invalid_token' END;
  END IF;
  PERFORM public.lock_group(v_group_id);

  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id FOR UPDATE;
  SELECT p.* INTO v_participant
  FROM guest_credentials.assignment_room_members m
  JOIN public.assignment_room_participants p ON p.room_id = m.room_id AND p.id = m.participant_id
  WHERE m.room_id = p_room_id
    AND m.token_digest = v_digest
    AND m.revoked_at IS NULL
    AND m.expires_at > clock_timestamp()
    AND p.removed_at IS NULL
  FOR UPDATE OF p, m;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  IF v_participant.user_id IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;
  IF v_participant.ledger_guest_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT * INTO v_guest FROM public.ledger_guests WHERE id = v_participant.ledger_guest_id;
  IF v_guest.claimed_by IS NOT NULL AND v_guest.claimed_by = v_actor THEN
    v_ack := jsonb_build_object(
      'groupId', v_group_id,
      'expenseId', v_room.ledger_expense_id,
      'ledgerVersion', v_guest.claimed_seq,
      'eventId', (
        SELECT e.id FROM public.group_events e
        WHERE e.group_id = v_group_id
          AND e.kind = 'guest_claimed'
          AND e.subject_user_id = v_actor
          AND e.payload->>'guestId' = v_guest.id::text
        ORDER BY e.id DESC
        LIMIT 1
      )
    );
  ELSE
    v_ack := public.claim_ledger_guest_participant(v_participant.ledger_guest_id);
  END IF;

  SELECT jsonb_build_object(
           'groupId', g.id,
           'currentEpoch', g.current_epoch,
           'sealedKeyring', '\x' || encode(v_room.guest_keyring_ct, 'hex'))
    INTO v_keyring
  FROM public.groups g
  WHERE g.id = v_group_id
    AND g.current_epoch = v_room.guest_keyring_epoch
    AND g.rotation_required_at IS NULL;

  RETURN jsonb_build_object('ack', v_ack, 'keyring', v_keyring);
END;
$$;

REVOKE ALL ON FUNCTION public.get_assignment_room_ledger_completion(uuid, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_assignment_room_ledger_completion(uuid, text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.redeem_assignment_room_ledger_guest(uuid, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.redeem_assignment_room_ledger_guest(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.get_assignment_room_initial_bill(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_assignment_room_initial_bill(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.redeem_assignment_room_ledger_guest(uuid, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.redeem_assignment_room_ledger_guest(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.redeem_assignment_room_ledger_guest(uuid, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.redeem_assignment_room_ledger_guest(uuid, text) TO authenticated;
