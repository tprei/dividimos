-- A bill change with no payment to correct is also tied to the ledger the device checked. A version that is already
-- there answers only the request whose corrections were written before it. One call corrects up to 200 payments.

CREATE OR REPLACE FUNCTION public.correct_payments(p_group_id uuid, p_corrections jsonb, p_expected_last_seq bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_correction record;
  v_payment record;
  v_corrected record;
  v_ack jsonb;
BEGIN
  IF p_group_id IS NULL OR p_expected_last_seq IS NULL
     OR jsonb_typeof(p_corrections) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_corrections) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  -- Null undoes the whole payment, so anything else that is not a payment is refused instead of read as that.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_corrections) AS c(correction)
    WHERE COALESCE(jsonb_typeof(c.correction->'p_payment'), 'missing') NOT IN ('null', 'object')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);
  PERFORM public.assert_ledger_at(p_group_id, p_expected_last_seq);

  FOR v_correction IN
    SELECT c.* FROM ROWS FROM (
      jsonb_to_recordset(p_corrections)
        AS (p_settlement_id uuid, p_author_generation integer, p_signature bytea, p_payment jsonb)
    ) WITH ORDINALITY AS c(settlement_id, author_generation, signature, payment, place)
    ORDER BY c.place
  LOOP
    SELECT s.from_id, g.claimed_by INTO v_corrected
    FROM public.ledger_settlements s
    LEFT JOIN public.ledger_guests g ON s.from_kind = 'guest' AND g.id = s.from_id
    WHERE s.id = v_correction.settlement_id AND s.group_id = p_group_id AND s.to_user_id = v_actor;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_not_found';
    END IF;
    v_ack := public.append_settlement_void(
      v_correction.settlement_id, v_correction.author_generation, v_correction.signature
    );

    IF jsonb_typeof(v_correction.payment) = 'object' THEN
      SELECT p.* INTO v_payment FROM jsonb_to_record(v_correction.payment) AS p(
        p_settlement_id uuid, p_operation_id uuid, p_from_kind public.participant_kind, p_from_id uuid,
        p_to_user_id uuid, p_epoch integer, p_author_generation integer, p_schema_version smallint, p_money_ct bytea,
        p_signature bytea, p_allow_overpay boolean
      );
      -- It takes the place of the one that was undone: a new payment, between the same two people.
      IF v_payment.p_to_user_id IS DISTINCT FROM v_actor
         OR (v_payment.p_from_id IS DISTINCT FROM v_corrected.from_id
             AND v_payment.p_from_id IS DISTINCT FROM v_corrected.claimed_by)
         OR EXISTS (SELECT 1 FROM public.ledger_settlements WHERE operation_id = v_payment.p_operation_id) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      v_ack := public.append_settlement(
        p_group_id, v_payment.p_settlement_id, v_payment.p_operation_id, v_payment.p_from_kind, v_payment.p_from_id,
        v_payment.p_to_user_id, v_payment.p_epoch, v_payment.p_author_generation, v_payment.p_schema_version,
        v_payment.p_money_ct, v_payment.p_signature, v_payment.p_allow_overpay, NULL::bytea, NULL::bytea
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ledgerVersion', v_ack->'ledgerVersion', 'eventId', v_ack->'eventId');
EXCEPTION
  WHEN data_exception THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
END;
$$;

ALTER FUNCTION public.correct_payments(uuid, jsonb, bigint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.correct_payments(uuid, jsonb, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.correct_payments(uuid, jsonb, bigint) FROM anon;
GRANT EXECUTE ON FUNCTION public.correct_payments(uuid, jsonb, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.correct_payments(uuid, jsonb, bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.append_corrected_expense_version(p_version jsonb, p_corrections jsonb, p_expected_last_seq bigint, p_room_id uuid DEFAULT NULL::uuid, p_room_bill_ct bytea DEFAULT NULL::bytea) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_l record;
  v_version_seq bigint;
BEGIN
  IF jsonb_typeof(p_corrections) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  SELECT * INTO v_l FROM public.room_ledger_version_fields(p_version, ARRAY['p_expected_version_no']);

  -- The functions below lock the room, then the receipt, then the group. The corrections lock the group, so the
  -- other two come first here.
  IF p_room_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('assignment-room-finalize:' || p_room_id::text, 0));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(e.creator_id::text || ':' || encode(e.receipt_digest, 'hex'), 0))
  FROM public.ledger_expenses e
  WHERE e.id = v_l.expense_id AND e.receipt_digest IS NOT NULL;
  PERFORM public.lock_group(v_l.group_id);

  PERFORM public.assert_member(v_l.group_id, v_actor);

  SELECT v.seq INTO v_version_seq FROM public.ledger_expense_versions v
  WHERE v.expense_id = v_l.expense_id AND v.version_no = v_l.version_no;
  IF v_version_seq IS NULL THEN
    IF p_corrections = '[]'::jsonb THEN
      PERFORM public.assert_ledger_at(v_l.group_id, p_expected_last_seq);
    ELSE
      PERFORM public.correct_payments(v_l.group_id, p_corrections, p_expected_last_seq);
    END IF;
  -- The version is there. It answers this request only when these same corrections were written before it.
  ELSIF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_corrections) AS c(p_settlement_id uuid, p_signature bytea, p_payment jsonb)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.ledger_settlements s
      WHERE s.id = c.p_settlement_id AND s.group_id = v_l.group_id
        AND s.void_signature = c.p_signature AND s.void_seq < v_version_seq
    ) OR (jsonb_typeof(c.p_payment) = 'object' AND NOT EXISTS (
      SELECT 1 FROM public.ledger_settlements k
      WHERE k.id = (c.p_payment->>'p_settlement_id')::uuid AND k.group_id = v_l.group_id
        AND k.signature = (c.p_payment->>'p_signature')::bytea AND k.seq < v_version_seq
    ))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  IF p_room_id IS NOT NULL THEN
    RETURN public.append_room_expense_version(p_room_id, p_version, p_room_bill_ct);
  END IF;
  RETURN public.append_ledger_expense_version(
    v_l.group_id, v_l.expense_id, v_l.version_no, v_l.epoch, v_l.author_generation, v_l.schema_version,
    v_l.lifecycle, v_l.participant_user_ids, v_l.money_ct, v_l.content_ct, v_l.prev_hash, v_l.signature,
    v_l.version_hash, v_l.guest_ids, NULL, v_l.expected_version_no, NULL, NULL, NULL
  );
EXCEPTION
  WHEN data_exception THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
END;
$$;

ALTER FUNCTION public.append_corrected_expense_version(jsonb, jsonb, bigint, uuid, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.append_corrected_expense_version(jsonb, jsonb, bigint, uuid, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.append_corrected_expense_version(jsonb, jsonb, bigint, uuid, bytea) FROM anon;
GRANT EXECUTE ON FUNCTION public.append_corrected_expense_version(jsonb, jsonb, bigint, uuid, bytea) TO authenticated;
GRANT EXECUTE ON FUNCTION public.append_corrected_expense_version(jsonb, jsonb, bigint, uuid, bytea) TO service_role;
