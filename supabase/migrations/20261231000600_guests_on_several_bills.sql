-- A guest belongs to the group, so any of its bills can list them, and whoever claims a guest is on each of those bills
-- like a member who was listed from the start. Amounts are ciphertext: that nobody ends up owing a guest is checked by
-- the devices (src/ledger/domain/fact-rules.ts).

-- The active bills that list a guest, each at its recorded version.
CREATE FUNCTION guest_credentials.ledger_guest_bills(p_guest_id uuid)
  RETURNS TABLE(expense_id uuid, creator_id uuid, version_no integer, seq bigint, participant_user_ids uuid[], guest_ids uuid[])
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT e.id, e.creator_id, v.version_no, v.seq, v.participant_user_ids, v.guest_ids
  FROM public.ledger_guests g
  JOIN public.ledger_expenses e ON e.group_id = g.group_id AND e.status = 'active'
  JOIN public.ledger_expense_versions v ON v.expense_id = e.id AND v.version_no = e.current_version_no
    AND v.group_id = e.group_id AND v.lifecycle = 'active'
  WHERE g.id = p_guest_id AND g.id = ANY (v.guest_ids)
$$;

ALTER FUNCTION guest_credentials.ledger_guest_bills(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION guest_credentials.ledger_guest_bills(uuid) FROM PUBLIC;

-- Everyone with an account on a bill: the members it lists, and whoever claimed a guest it lists.
CREATE FUNCTION guest_credentials.ledger_bill_accounts(p_participant_user_ids uuid[], p_guest_ids uuid[]) RETURNS uuid[]
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT p_participant_user_ids || ARRAY(
    SELECT g.claimed_by FROM public.ledger_guests g
    WHERE g.id = ANY (p_guest_ids) AND g.claimed_by IS NOT NULL
    ORDER BY g.id
  )
$$;

ALTER FUNCTION guest_credentials.ledger_bill_accounts(uuid[], uuid[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION guest_credentials.ledger_bill_accounts(uuid[], uuid[]) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.append_ledger_expense_version(p_group_id uuid, p_expense_id uuid, p_version_no integer, p_epoch integer, p_author_generation integer, p_schema_version smallint, p_lifecycle public.expense_status, p_participant_user_ids uuid[], p_money_ct bytea, p_content_ct bytea, p_prev_hash bytea, p_signature bytea, p_version_hash bytea, p_guest_ids uuid[], p_client_id uuid DEFAULT NULL, p_expected_version_no integer DEFAULT NULL, p_receipt_digest bytea DEFAULT NULL, p_assignment_room_id uuid DEFAULT NULL, p_room_bill_ct bytea DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_rotation_required timestamptz;
  v_current_epoch integer;
  v_expense_id uuid;
  v_expense_status public.expense_status;
  v_expense_group uuid;
  v_expense_creator uuid;
  v_expense_receipt_digest bytea;
  v_current_version_no integer;
  v_replay_author uuid;
  v_replay_version_hash bytea;
  v_accounts uuid[];
  v_prev_accounts uuid[];
  v_prev_guest_ids uuid[];
  v_same_people_back boolean;
  v_prev_lifecycle public.expense_status;
  v_restoring boolean;
  v_seq bigint;
  v_event_kind public.event_kind;
  v_event_id bigint;
  v_participant uuid;
  v_guest_id uuid;
  v_guest public.ledger_guests%ROWTYPE;
  v_constraint text;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_expense_id IS NULL
     OR p_version_no IS NULL OR p_epoch IS NULL OR p_author_generation IS NULL
     OR p_schema_version IS NULL OR p_lifecycle IS NULL
     OR p_participant_user_ids IS NULL OR p_money_ct IS NULL OR p_content_ct IS NULL
     OR p_prev_hash IS NULL OR p_signature IS NULL OR p_version_hash IS NULL
     OR p_guest_ids IS NULL
     OR (p_version_no = 1 AND p_client_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_version_no = 1 THEN
    IF p_receipt_digest IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(
        hashtextextended(v_actor::text || ':' || encode(p_receipt_digest, 'hex'), 0)
      );
    END IF;
  ELSE
    SELECT creator_id, receipt_digest
      INTO v_expense_creator, v_expense_receipt_digest
    FROM public.ledger_expenses WHERE id = p_expense_id;
    IF p_lifecycle = 'active' AND v_expense_receipt_digest IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(
        hashtextextended(v_expense_creator::text || ':' || encode(v_expense_receipt_digest, 'hex'), 0)
      );
    END IF;
  END IF;
  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  -- A room id is reserved for its own room's version 1, and every later
  -- version of a room-bound expense arrives only through the room path.
  IF p_assignment_room_id IS NULL THEN
    IF p_room_bill_ct IS NOT NULL OR EXISTS (
      SELECT 1 FROM public.assignment_rooms r
      WHERE (p_version_no = 1 AND r.id IN (p_client_id, p_expense_id))
         OR (p_version_no <> 1 AND r.ledger_expense_id = p_expense_id)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  ELSIF p_receipt_digest IS NOT NULL
     OR p_room_bill_ct IS NULL
     OR octet_length(p_room_bill_ct) NOT BETWEEN 1 AND 65536
     OR NOT EXISTS (
       SELECT 1 FROM public.assignment_rooms r
       WHERE r.id = p_assignment_room_id
         AND CASE WHEN p_version_no = 1
               THEN r.ledger_expense_id IS NULL AND p_expense_id = r.id AND p_client_id = r.id
               ELSE r.ledger_expense_id = p_expense_id
             END
     ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_version_no = 1 THEN
    SELECT e.id, e.group_id, e.status, ev.author_id, ev.seq
      INTO v_expense_id, v_expense_group, v_expense_status, v_replay_author, v_seq
    FROM public.ledger_expenses e
    JOIN public.ledger_expense_versions ev ON ev.expense_id = e.id AND ev.version_no = 1
    WHERE e.client_id = p_client_id;
    IF FOUND THEN
      IF v_expense_id <> p_expense_id OR v_expense_group <> p_group_id OR v_replay_author <> v_actor THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      IF v_expense_status = 'deleted' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'expense_deleted';
      END IF;
      RETURN jsonb_build_object('expenseId', p_expense_id, 'versionNo', 1, 'ledgerVersion', v_seq, 'eventId', NULL);
    END IF;
  ELSE
    SELECT group_id, creator_id, current_version_no, receipt_digest
      INTO v_expense_group, v_expense_creator, v_current_version_no, v_expense_receipt_digest
    FROM public.ledger_expenses WHERE id = p_expense_id;
    IF v_expense_group IS NULL OR v_expense_group <> p_group_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'expense_not_found';
    END IF;

    SELECT author_id, version_hash, seq
      INTO v_replay_author, v_replay_version_hash, v_seq
    FROM public.ledger_expense_versions
    WHERE expense_id = p_expense_id AND version_no = p_version_no;
    IF v_replay_version_hash IS NOT NULL THEN
      IF v_replay_author = v_actor AND v_replay_version_hash = p_version_hash THEN
        RETURN jsonb_build_object(
          'expenseId', p_expense_id,
          'versionNo', p_version_no,
          'ledgerVersion', v_seq,
          'eventId', NULL
        );
      END IF;
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
    END IF;
  END IF;

  -- A closed DM keeps its facts replayable; only new writes stop here.
  PERFORM public.assert_dm_open(p_group_id);

  SELECT rotation_required_at, current_epoch
    INTO v_rotation_required, v_current_epoch
  FROM public.groups WHERE id = p_group_id;
  IF v_rotation_required IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;
  IF v_current_epoch IS NULL OR v_current_epoch <> p_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_author_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;
  IF p_schema_version <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unsupported_schema';
  END IF;

  IF octet_length(p_money_ct) NOT BETWEEN 1 AND 4096
     OR octet_length(p_content_ct) NOT BETWEEN 1 AND 65536
     OR octet_length(p_prev_hash) <> 32
     OR octet_length(p_signature) <> 64
     OR octet_length(p_version_hash) <> 32
     OR (p_receipt_digest IS NOT NULL AND octet_length(p_receipt_digest) <> 32) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF cardinality(p_participant_user_ids) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF p_participant_user_ids IS DISTINCT FROM (
    SELECT array_agg(x ORDER BY x)
    FROM (SELECT DISTINCT unnest(p_participant_user_ids) AS x) sorted
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF cardinality(p_participant_user_ids) + cardinality(p_guest_ids) > 50
     OR p_guest_ids IS DISTINCT FROM ARRAY(SELECT DISTINCT id FROM unnest(p_guest_ids) AS g(id) ORDER BY id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_accounts := guest_credentials.ledger_bill_accounts(p_participant_user_ids, p_guest_ids);
  v_prev_accounts := '{}'::uuid[];
  v_prev_guest_ids := '{}'::uuid[];
  v_same_people_back := false;
  v_prev_lifecycle := 'active';
  IF p_version_no <> 1 THEN
    IF p_expected_version_no IS DISTINCT FROM v_current_version_no
       OR p_version_no::bigint <> v_current_version_no::bigint + 1 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
    END IF;
    SELECT guest_credentials.ledger_bill_accounts(participant_user_ids, guest_ids), lifecycle, guest_ids,
           lifecycle = 'deleted' AND participant_user_ids = p_participant_user_ids AND guest_ids = p_guest_ids
      INTO v_prev_accounts, v_prev_lifecycle, v_prev_guest_ids, v_same_people_back
    FROM public.ledger_expense_versions
    WHERE expense_id = p_expense_id AND version_no = v_current_version_no;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
    END IF;

    -- The recorded head may be invalid. Only clients can identify the last valid parties.
    IF v_actor <> v_expense_creator AND NOT EXISTS (
      SELECT 1 FROM public.ledger_expense_versions ev
      WHERE ev.expense_id = p_expense_id
        AND v_actor = ANY (guest_credentials.ledger_bill_accounts(ev.participant_user_ids, ev.guest_ids))
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_expense_party';
    END IF;
  END IF;

  v_restoring := p_lifecycle = 'active' AND v_prev_lifecycle = 'deleted';
  IF EXISTS (
    SELECT 1 FROM unnest(v_accounts) AS u(id)
    WHERE u.id IS NULL OR (
      (v_restoring OR NOT (u.id = ANY (v_prev_accounts)))
      AND NOT EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = p_group_id AND gm.user_id = u.id
          AND (gm.status = 'accepted' OR (gm.status = 'invited' AND NOT v_restoring))
      )
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'participant_not_member';
  END IF;
  -- Nobody is on an active bill twice, by account and as the guest they claimed. A deleted bill comes back with the
  -- people it had, so whoever claimed one of its guests meanwhile can be on it twice until it is edited.
  IF p_lifecycle = 'active' AND NOT v_same_people_back
     AND cardinality(v_accounts) <> (SELECT count(DISTINCT a.id) FROM unnest(v_accounts) AS a(id)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'duplicate_participant';
  END IF;
  FOREACH v_participant IN ARRAY p_participant_user_ids LOOP
    IF NOT (v_participant = ANY (v_prev_accounts)) THEN
      PERFORM public.assert_user_contact_allowed(v_actor, v_participant);
    END IF;
  END LOOP;

  IF p_version_no = 1 THEN
    IF p_expected_version_no IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF p_lifecycle <> 'active' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF NOT (v_actor = ANY (p_participant_user_ids)) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'creator_not_participant';
    END IF;

    IF p_receipt_digest IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.ledger_expenses e
      WHERE e.creator_id = v_actor AND e.receipt_digest = p_receipt_digest AND e.status = 'active'
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'duplicate_receipt';
    END IF;

    BEGIN
      INSERT INTO public.ledger_expenses
        (id, client_id, group_id, creator_id, status, current_version_no, receipt_digest)
      VALUES
        (p_expense_id, p_client_id, p_group_id, v_actor, 'active', 1, p_receipt_digest);
    EXCEPTION
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint = 'ledger_expenses_creator_receipt_active_idx' THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'duplicate_receipt';
        END IF;
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END;
  ELSIF v_restoring AND v_expense_receipt_digest IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.ledger_expenses e
    WHERE e.creator_id = v_expense_creator
      AND e.receipt_digest = v_expense_receipt_digest
      AND e.status = 'active'
      AND e.id <> p_expense_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'duplicate_receipt';
  END IF;

  FOREACH v_guest_id IN ARRAY p_guest_ids LOOP
    IF v_guest_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF EXISTS (SELECT 1 FROM public.users WHERE id = v_guest_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    INSERT INTO public.ledger_guests (id, group_id, created_in_expense_id)
    VALUES (v_guest_id, p_group_id, p_expense_id)
    ON CONFLICT (id) DO NOTHING;
    IF NOT FOUND THEN
      SELECT * INTO v_guest FROM public.ledger_guests WHERE id = v_guest_id;
      IF v_guest.group_id IS DISTINCT FROM p_group_id THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      -- Whoever claimed a guest goes on other bills by account. The guest only stays on a bill that listed them until
      -- now, or comes in with a room, where the host may have said who they are right before they claimed it.
      IF v_guest.claimed_by IS NOT NULL
         AND NOT (p_version_no = 1 AND p_assignment_room_id IS NOT NULL)
         AND NOT (v_guest_id = ANY (v_prev_guest_ids)) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_claimed';
      END IF;
    END IF;
  END LOOP;

  v_seq := public.next_ledger_seq(p_group_id);

  INSERT INTO public.ledger_expense_versions
    (expense_id, version_no, group_id, seq, author_id, author_generation, epoch,
     schema_version, lifecycle, participant_user_ids, guest_ids, money_ct, content_ct,
     prev_hash, signature, version_hash, room_bill_ct)
  VALUES
    (p_expense_id, p_version_no, p_group_id, v_seq, v_actor, p_author_generation, p_epoch,
     p_schema_version, p_lifecycle, p_participant_user_ids, p_guest_ids, p_money_ct, p_content_ct,
     p_prev_hash, p_signature, p_version_hash, p_room_bill_ct);

  BEGIN
    UPDATE public.ledger_expenses
    SET current_version_no = p_version_no,
        status = p_lifecycle,
        deleted_at = CASE WHEN p_lifecycle = 'deleted' THEN now() ELSE NULL END
    WHERE id = p_expense_id;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_constraint = 'ledger_expenses_creator_receipt_active_idx' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'duplicate_receipt';
      END IF;
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  UPDATE public.groups
  SET financial_history_shared_at = now()
  WHERE id = p_group_id
    AND financial_history_shared_at IS NULL
    AND (
      (SELECT count(*) FROM public.group_members
       WHERE group_id = p_group_id AND status = 'accepted') > 1
      OR EXISTS (
        SELECT 1
        FROM unnest(p_participant_user_ids) AS u(id)
        JOIN public.group_members gm
          ON gm.group_id = p_group_id AND gm.user_id = u.id
        WHERE u.id <> v_actor AND gm.status IN ('invited', 'accepted')
      )
    );

  IF p_version_no = 1 THEN
    v_event_kind := 'expense_created';
  ELSIF p_lifecycle = 'deleted' THEN
    v_event_kind := 'expense_deleted';
  ELSIF v_prev_lifecycle = 'deleted' THEN
    v_event_kind := 'expense_restored';
  ELSE
    v_event_kind := 'expense_edited';
  END IF;

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_expense_id, ledger_seq, subject_user_id, payload)
  VALUES (p_group_id, v_actor, v_event_kind, p_expense_id, v_seq, NULL, '{}'::jsonb)
  RETURNING id INTO v_event_id;

  PERFORM public.broadcast_group(p_group_id, v_seq, v_event_id);

  RETURN jsonb_build_object(
    'expenseId', p_expense_id,
    'versionNo', p_version_no,
    'ledgerVersion', v_seq,
    'eventId', v_event_id
  );
END;
$$;

ALTER FUNCTION public.append_ledger_expense_version(uuid, uuid, integer, integer, integer, smallint, public.expense_status, uuid[], bytea, bytea, bytea, bytea, bytea, uuid[], uuid, integer, bytea, uuid, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.append_ledger_expense_version(uuid, uuid, integer, integer, integer, smallint, public.expense_status, uuid[], bytea, bytea, bytea, bytea, bytea, uuid[], uuid, integer, bytea, uuid, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.append_ledger_expense_version(uuid, uuid, integer, integer, integer, smallint, public.expense_status, uuid[], bytea, bytea, bytea, bytea, bytea, uuid[], uuid, integer, bytea, uuid, bytea) TO service_role;

CREATE OR REPLACE FUNCTION public.append_settlement(p_group_id uuid, p_settlement_id uuid, p_operation_id uuid, p_from_kind public.participant_kind, p_from_id uuid, p_to_user_id uuid, p_epoch integer, p_author_generation integer, p_schema_version smallint, p_money_ct bytea, p_signature bytea, p_allow_overpay boolean, p_bill_ct bytea, p_bill_signature bytea) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_rotation_required timestamptz;
  v_current_epoch integer;
  v_existing public.ledger_settlements;
  v_guest_group uuid;
  v_seq bigint;
  v_event_id bigint;
  v_subject_user_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_settlement_id IS NULL OR p_operation_id IS NULL
     OR p_from_kind IS NULL OR p_from_id IS NULL OR p_to_user_id IS NULL
     OR p_epoch IS NULL OR p_author_generation IS NULL OR p_schema_version IS NULL
     OR p_money_ct IS NULL OR p_signature IS NULL OR p_allow_overpay IS NULL
     OR (p_bill_ct IS NULL) <> (p_bill_signature IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT * INTO v_existing FROM public.ledger_settlements WHERE operation_id = p_operation_id;
  IF FOUND THEN
    IF v_existing.group_id <> p_group_id
       OR v_existing.from_kind <> p_from_kind OR v_existing.from_id <> p_from_id
       OR v_existing.to_user_id <> p_to_user_id
       OR v_existing.author_id <> v_actor
       OR v_existing.allow_overpay <> p_allow_overpay THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_existing.void_seq IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_voided';
    END IF;
    RETURN jsonb_build_object(
      'settlementId', v_existing.id,
      'ledgerVersion', v_existing.seq,
      'eventId', NULL
    );
  END IF;

  IF v_actor <> p_to_user_id
     AND NOT (p_from_kind = 'user' AND v_actor = p_from_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_party';
  END IF;

  -- A closed DM keeps its facts replayable; only new writes stop here.
  PERFORM public.assert_dm_open(p_group_id);

  IF p_from_kind = 'guest' THEN
    SELECT group_id INTO v_guest_group FROM public.ledger_guests WHERE id = p_from_id;
    IF v_guest_group IS NULL OR v_guest_group <> p_group_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.ledger_guests
      WHERE id = p_from_id AND claimed_by IS NOT NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_claimed';
    END IF;
    -- Receivable only while an active bill lists the guest.
    IF NOT EXISTS (SELECT 1 FROM guest_credentials.ledger_guest_bills(p_from_id)) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_not_receivable';
    END IF;
  END IF;

  IF p_from_id = p_to_user_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_from_kind = 'user' AND NOT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group_id AND user_id = p_from_id AND status = 'accepted'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'counterparty_not_member';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group_id AND user_id = p_to_user_id AND status = 'accepted'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'counterparty_not_member';
  END IF;

  IF p_from_kind = 'user' AND p_allow_overpay THEN
    PERFORM public.assert_user_contact_allowed(p_from_id, p_to_user_id);
  END IF;

  IF octet_length(p_money_ct) NOT BETWEEN 1 AND 1024
     OR octet_length(p_signature) <> 64
     OR octet_length(p_bill_ct) NOT BETWEEN 1 AND 256
     OR octet_length(p_bill_signature) <> 64 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT rotation_required_at, current_epoch
    INTO v_rotation_required, v_current_epoch
  FROM public.groups WHERE id = p_group_id;
  IF v_rotation_required IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;
  IF v_current_epoch IS NULL OR v_current_epoch <> p_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_author_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;
  IF p_schema_version <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unsupported_schema';
  END IF;

  v_seq := public.next_ledger_seq(p_group_id);

  BEGIN
    INSERT INTO public.ledger_settlements
      (id, operation_id, group_id, seq, from_kind, from_id, to_user_id,
       author_id, author_generation, epoch, schema_version, money_ct, signature, allow_overpay,
       bill_ct, bill_signature)
    VALUES
      (p_settlement_id, p_operation_id, p_group_id, v_seq, p_from_kind, p_from_id, p_to_user_id,
       v_actor, p_author_generation, p_epoch, p_schema_version, p_money_ct, p_signature, p_allow_overpay,
       p_bill_ct, p_bill_signature);
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  UPDATE public.groups
  SET financial_history_shared_at = now()
  WHERE id = p_group_id AND financial_history_shared_at IS NULL;

  v_subject_user_id := CASE
    WHEN p_from_kind = 'user' AND v_actor <> p_from_id THEN p_from_id
    ELSE NULL
  END;

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_settlement_id, ledger_seq, subject_user_id, payload)
  VALUES (p_group_id, v_actor, 'settlement_recorded', p_settlement_id, v_seq, v_subject_user_id, '{}'::jsonb)
  RETURNING id INTO v_event_id;

  PERFORM public.broadcast_group(p_group_id, v_seq, v_event_id);

  RETURN jsonb_build_object(
    'settlementId', p_settlement_id,
    'ledgerVersion', v_seq,
    'eventId', v_event_id
  );
END;
$$;

ALTER FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean, bytea, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean, bytea, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean, bytea, bytea) FROM anon;
GRANT EXECUTE ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean, bytea, bytea) TO authenticated;
GRANT EXECUTE ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean, bytea, bytea) TO service_role;
