-- supersedes: public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea) introduced 20261102041200
-- supersedes: public.get_ledger_since(uuid, bigint, integer) introduced 20261102044000
DROP FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea);

CREATE FUNCTION public.append_settlement(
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
  p_signature bytea,
  p_allow_overpay boolean
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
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
     OR p_money_ct IS NULL OR p_signature IS NULL OR p_allow_overpay IS NULL THEN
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

  IF p_from_kind = 'user' AND p_allow_overpay THEN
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
       author_id, author_generation, epoch, schema_version, money_ct, signature, allow_overpay)
    VALUES
      (p_settlement_id, p_operation_id, p_group_id, v_seq, p_from_kind, p_from_id, p_to_user_id,
       v_actor, p_author_generation, p_epoch, p_schema_version, p_money_ct, p_signature, p_allow_overpay);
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

REVOKE ALL ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_ledger_since(
  p_group_id uuid,
  p_after_seq bigint,
  p_limit integer DEFAULT 500
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_limit integer;
  v_last_seq bigint;
  v_facts jsonb;
  v_has_more boolean := false;
  v_ledger_version bigint;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_after_seq IS NULL OR p_after_seq < 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  v_limit := COALESCE(p_limit, 500);
  IF v_limit < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_limit := least(v_limit, 500);

  WITH all_facts AS (
    SELECT v.seq AS fact_seq,
           jsonb_build_object(
             'kind', 'expense_version',
             'seq', v.seq,
             'groupId', v.group_id,
             'expenseId', v.expense_id,
             'versionNo', v.version_no,
             'authorId', v.author_id,
             'authorGeneration', v.author_generation,
             'epoch', v.epoch,
             'schemaVersion', v.schema_version,
             'lifecycle', v.lifecycle::text,
             'participantUserIds', to_jsonb(v.participant_user_ids),
             'guestIds', to_jsonb(v.guest_ids),
             'moneyCt', '\x' || encode(v.money_ct, 'hex'),
             'contentHash', '\x' || encode(v.content_hash, 'hex'),
             'prevHash', '\x' || encode(v.prev_hash, 'hex'),
             'signature', '\x' || encode(v.signature, 'hex'),
             'createdAt', v.created_at
           ) AS fact
    FROM public.ledger_expense_versions v
    WHERE v.group_id = p_group_id AND v.seq > p_after_seq
    UNION ALL
    SELECT s.seq,
           jsonb_build_object(
             'kind', 'settlement',
             'seq', s.seq,
             'groupId', s.group_id,
             'settlementId', s.id,
             'operationId', s.operation_id,
             'fromKind', s.from_kind::text,
             'fromId', s.from_id,
             'toUserId', s.to_user_id,
             'authorId', s.author_id,
             'authorGeneration', s.author_generation,
             'epoch', s.epoch,
             'schemaVersion', s.schema_version,
             'moneyCt', '\x' || encode(s.money_ct, 'hex'),
             'signature', '\x' || encode(s.signature, 'hex'),
             'allowOverpay', s.allow_overpay,
             'createdAt', s.created_at
           )
    FROM public.ledger_settlements s
    WHERE s.group_id = p_group_id AND s.seq > p_after_seq
    UNION ALL
    SELECT s.void_seq,
           jsonb_build_object(
             'kind', 'settlement_void',
             'seq', s.void_seq,
             'groupId', s.group_id,
             'settlementId', s.id,
             'authorId', s.void_author_id,
             'authorGeneration', s.void_author_generation,
             'signature', '\x' || encode(s.void_signature, 'hex'),
             'createdAt', s.voided_at
           )
    FROM public.ledger_settlements s
    WHERE s.group_id = p_group_id AND s.void_seq IS NOT NULL AND s.void_seq > p_after_seq
    UNION ALL
    SELECT m.seq,
           jsonb_build_object(
             'kind', 'membership',
             'seq', m.seq,
             'groupId', m.group_id,
             'userId', m.user_id,
             'change', m.change,
             'createdAt', m.created_at
           )
    FROM public.ledger_membership_facts m
    WHERE m.group_id = p_group_id AND m.seq > p_after_seq
    UNION ALL
    SELECT g.claimed_seq,
           jsonb_build_object(
             'kind', 'guest_claim',
             'seq', g.claimed_seq,
             'groupId', g.group_id,
             'guestId', g.id,
             'userId', g.claimed_by,
             'createdAt', g.claimed_at
           )
    FROM public.ledger_guests g
    WHERE g.group_id = p_group_id
      AND g.claimed_by IS NOT NULL AND g.claimed_seq IS NOT NULL AND g.claimed_seq > p_after_seq
  )
  SELECT COALESCE(jsonb_agg(fact ORDER BY fact_seq), '[]'::jsonb), max(fact_seq)
  INTO v_facts, v_last_seq
  FROM (SELECT fact, fact_seq FROM all_facts ORDER BY fact_seq LIMIT v_limit) page;

  IF v_last_seq IS NOT NULL THEN
    v_has_more :=
       EXISTS (SELECT 1 FROM public.ledger_expense_versions x WHERE x.group_id = p_group_id AND x.seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_settlements x WHERE x.group_id = p_group_id AND x.seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_settlements x WHERE x.group_id = p_group_id AND x.void_seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_membership_facts x WHERE x.group_id = p_group_id AND x.seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_guests x WHERE x.group_id = p_group_id AND x.claimed_seq > v_last_seq);
  END IF;

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  RETURN jsonb_build_object('facts', v_facts, 'ledgerVersion', v_ledger_version, 'hasMore', v_has_more);
END;
$$;

REVOKE ALL ON FUNCTION public.get_ledger_since(uuid, bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ledger_since(uuid, bigint, integer) TO authenticated, service_role;
