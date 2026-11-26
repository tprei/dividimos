SET lock_timeout = '5s';

ALTER TABLE public.group_events ADD COLUMN ledger_seq bigint;

CREATE OR REPLACE FUNCTION public.append_expense_version(
  p_group_id uuid,
  p_expense_id uuid,
  p_version_no integer,
  p_epoch integer,
  p_author_generation integer,
  p_schema_version smallint,
  p_lifecycle public.expense_status,
  p_participant_user_ids uuid[],
  p_money_ct bytea,
  p_content_ct bytea,
  p_prev_hash bytea,
  p_signature bytea,
  p_version_hash bytea,
  p_guest_ids uuid[],
  p_client_id uuid DEFAULT NULL,
  p_expected_version_no integer DEFAULT NULL,
  p_receipt_digest bytea DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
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
  v_prev_participants uuid[];
  v_prev_lifecycle public.expense_status;
  v_restoring boolean;
  v_seq bigint;
  v_event_kind public.event_kind;
  v_event_id bigint;
  v_participant uuid;
  v_guest_id uuid;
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

  IF p_version_no = 1 THEN
    IF EXISTS (SELECT 1 FROM public.assignment_rooms r WHERE r.id = p_client_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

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
  v_prev_participants := '{}'::uuid[];
  v_prev_lifecycle := 'active';
  IF p_version_no <> 1 THEN
    IF p_expected_version_no IS DISTINCT FROM v_current_version_no
       OR p_version_no::bigint <> v_current_version_no::bigint + 1 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
    END IF;
    SELECT participant_user_ids, lifecycle INTO v_prev_participants, v_prev_lifecycle
    FROM public.ledger_expense_versions
    WHERE expense_id = p_expense_id AND version_no = v_current_version_no;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
    END IF;

    -- The recorded head may be invalid. Only clients can identify the last valid parties.
    IF v_actor <> v_expense_creator AND NOT EXISTS (
      SELECT 1 FROM public.ledger_expense_versions ev
      WHERE ev.expense_id = p_expense_id AND v_actor = ANY (ev.participant_user_ids)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_expense_party';
    END IF;
  END IF;

  v_restoring := p_lifecycle = 'active' AND v_prev_lifecycle = 'deleted';
  IF EXISTS (
    SELECT 1 FROM unnest(p_participant_user_ids) AS u(id)
    WHERE u.id IS NULL OR (
      (v_restoring OR NOT (u.id = ANY (v_prev_participants)))
      AND NOT EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = p_group_id AND gm.user_id = u.id
          AND (gm.status = 'accepted' OR (gm.status = 'invited' AND NOT v_restoring))
      )
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'participant_not_member';
  END IF;
  FOREACH v_participant IN ARRAY p_participant_user_ids LOOP
    IF NOT (v_participant = ANY (v_prev_participants)) THEN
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
    IF NOT FOUND AND NOT EXISTS (
      SELECT 1 FROM public.ledger_guests g
      WHERE g.id = v_guest_id AND g.group_id = p_group_id AND g.created_in_expense_id = p_expense_id
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  END LOOP;

  v_seq := public.next_ledger_seq(p_group_id);

  INSERT INTO public.ledger_expense_versions
    (expense_id, version_no, group_id, seq, author_id, author_generation, epoch,
     schema_version, lifecycle, participant_user_ids, money_ct, content_ct,
     prev_hash, signature, version_hash)
  VALUES
    (p_expense_id, p_version_no, p_group_id, v_seq, v_actor, p_author_generation, p_epoch,
     p_schema_version, p_lifecycle, p_participant_user_ids, p_money_ct, p_content_ct,
     p_prev_hash, p_signature, p_version_hash);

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

REVOKE ALL ON FUNCTION public.append_expense_version(uuid, uuid, integer, integer, integer, smallint, public.expense_status, uuid[], bytea, bytea, bytea, bytea, bytea, uuid[], uuid, integer, bytea)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_expense_version(uuid, uuid, integer, integer, integer, smallint, public.expense_status, uuid[], bytea, bytea, bytea, bytea, bytea, uuid[], uuid, integer, bytea)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.append_settlement(
  p_group_id uuid,
  p_settlement_id uuid,
  p_operation_id uuid,
  p_from_kind public.participant_kind,
  p_from_id uuid,
  p_to_user_id uuid,
  p_epoch integer,
  p_author_generation integer,
  p_schema_version smallint,
  p_money_ct bytea,
  p_signature bytea
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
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
     OR p_money_ct IS NULL OR p_signature IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT * INTO v_existing FROM public.ledger_settlements WHERE operation_id = p_operation_id;
  IF FOUND THEN
    IF v_existing.group_id <> p_group_id
       OR v_existing.from_kind <> p_from_kind OR v_existing.from_id <> p_from_id
       OR v_existing.to_user_id <> p_to_user_id
       OR v_existing.author_id <> v_actor THEN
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

  IF p_from_kind = 'user' THEN
    PERFORM public.assert_user_contact_allowed(p_from_id, p_to_user_id);
  END IF;

  IF octet_length(p_money_ct) NOT BETWEEN 1 AND 1024
     OR octet_length(p_signature) <> 64 THEN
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
       author_id, author_generation, epoch, schema_version, money_ct, signature)
    VALUES
      (p_settlement_id, p_operation_id, p_group_id, v_seq, p_from_kind, p_from_id, p_to_user_id,
       v_actor, p_author_generation, p_epoch, p_schema_version, p_money_ct, p_signature);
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

CREATE OR REPLACE FUNCTION public.append_settlement_void(
  p_settlement_id uuid,
  p_author_generation integer,
  p_signature bytea
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_group_id uuid;
  v_settlement public.ledger_settlements;
  v_seq bigint;
  v_event_id bigint;
  v_subject_user_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_author_generation IS NULL OR p_signature IS NULL
     OR octet_length(p_signature) <> 64 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT group_id INTO v_group_id FROM public.ledger_settlements WHERE id = p_settlement_id;
  IF v_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_not_found';
  END IF;

  PERFORM public.lock_group(v_group_id);
  PERFORM public.assert_member(v_group_id, v_actor);

  SELECT * INTO v_settlement FROM public.ledger_settlements WHERE id = p_settlement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_not_found';
  END IF;

  IF NOT (
    (v_settlement.from_kind = 'user' AND v_settlement.from_id = v_actor)
    OR v_settlement.to_user_id = v_actor
    OR (v_settlement.from_kind = 'guest' AND EXISTS (
      SELECT 1 FROM public.ledger_guests g
      WHERE g.id = v_settlement.from_id AND g.claimed_by = v_actor
    ))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_party';
  END IF;

  IF v_settlement.void_seq IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_voided';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.groups WHERE id = v_group_id AND rotation_required_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_author_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  v_seq := public.next_ledger_seq(v_group_id);

  UPDATE public.ledger_settlements
  SET void_seq = v_seq,
      void_author_id = v_actor,
      void_author_generation = p_author_generation,
      void_signature = p_signature,
      voided_at = now()
  WHERE id = p_settlement_id;

  v_subject_user_id := CASE
    WHEN v_settlement.from_kind = 'user' AND v_settlement.from_id <> v_actor THEN v_settlement.from_id
    ELSE NULL
  END;

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_settlement_id, ledger_seq, subject_user_id, payload)
  VALUES (v_group_id, v_actor, 'settlement_voided', p_settlement_id, v_seq, v_subject_user_id, '{}'::jsonb)
  RETURNING id INTO v_event_id;

  PERFORM public.broadcast_group(v_group_id, v_seq, v_event_id);

  RETURN jsonb_build_object(
    'ledgerVersion', v_seq,
    'eventId', v_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.append_settlement_void(uuid, integer, bytea)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_settlement_void(uuid, integer, bytea)
  TO authenticated, service_role;
