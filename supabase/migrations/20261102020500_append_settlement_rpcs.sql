-- Encrypted settlements and their voids. The server cannot judge money:
-- there is no balance projection on this path, so two settlements covering
-- the same debt both store and the client fold decides validity. Identity
-- is carried by operation_id (idempotency key, unique) and settlement_id
-- (row identity, client-minted). Guests owe as debtors only; a claimed
-- guest can no longer settle, and the creditor or the guest's claimer may
-- void guest settlements recorded before the claim. Authorization runs
-- after the group lock so membership, claim state and contact rules always
-- read post-lock state, and the operation replay acks before the epoch
-- checks so a retry that races a rotation still learns its fact is stored.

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
  v_ledger_version bigint;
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

  SELECT * INTO v_existing FROM public.ledger_settlements WHERE operation_id = p_operation_id;
  IF FOUND THEN
    IF v_existing.id <> p_settlement_id OR v_existing.group_id <> p_group_id
       OR v_existing.from_kind <> p_from_kind OR v_existing.from_id <> p_from_id
       OR v_existing.to_user_id <> p_to_user_id
       OR v_existing.author_id <> v_actor
       OR v_existing.money_ct IS DISTINCT FROM p_money_ct
       OR v_existing.signature IS DISTINCT FROM p_signature THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_existing.void_seq IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_voided';
    END IF;
    SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;
    RETURN jsonb_build_object(
      'settlementId', v_existing.id,
      'ledgerVersion', v_ledger_version,
      'eventId', NULL
    );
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
  v_ledger_version := v_seq;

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

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_settlement_id, subject_user_id, payload)
  VALUES (p_group_id, v_actor, 'settlement_recorded', p_settlement_id, v_subject_user_id, '{}'::jsonb)
  RETURNING id INTO v_event_id;

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'settlementId', p_settlement_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;

CREATE FUNCTION public.append_settlement_void(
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
  v_ledger_version bigint;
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

  SELECT * INTO v_settlement FROM public.ledger_settlements WHERE id = p_settlement_id;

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
  PERFORM public.assert_member(v_group_id, v_actor);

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
  v_ledger_version := v_seq;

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

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_settlement_id, subject_user_id, payload)
  VALUES (v_group_id, v_actor, 'settlement_voided', p_settlement_id, v_subject_user_id, '{}'::jsonb)
  RETURNING id INTO v_event_id;

  PERFORM public.broadcast_group(v_group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'ledgerVersion', v_ledger_version,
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
