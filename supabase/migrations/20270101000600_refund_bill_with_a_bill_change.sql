-- A bill change can leave a guest owed more than whoever changes it ever received from them. The rest is given back on
-- a bill of its own, paid by the person changing the bill, with all of it the guest's share. It is written in the same
-- transaction as the corrected payments and the changed bill, so a refusal or a lost connection writes none of them.

CREATE FUNCTION public.append_refunded_expense_version(p_version jsonb, p_corrections jsonb, p_expected_last_seq bigint, p_refund_bill jsonb, p_room_id uuid DEFAULT NULL::uuid, p_room_bill_ct bytea DEFAULT NULL::bytea) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_l record;
  v_r record;
  v_version_seq bigint;
BEGIN
  SELECT * INTO v_l FROM public.room_ledger_version_fields(p_version, ARRAY['p_expected_version_no']);
  SELECT * INTO v_r FROM public.room_ledger_version_fields(p_refund_bill, ARRAY['p_client_id']);
  IF p_expected_last_seq IS NULL
     OR jsonb_typeof(p_corrections) IS DISTINCT FROM 'array'
     OR v_r.group_id IS DISTINCT FROM v_l.group_id
     OR v_r.version_no IS DISTINCT FROM 1
     OR v_r.client_id IS DISTINCT FROM v_r.expense_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  -- The functions below lock the room, then the receipt, then the group. The corrections and the refund bill lock the
  -- group, so the other two come first here.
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
  IF v_version_seq IS NOT NULL THEN
    -- The version is there. It answers this request only when this same refund bill was written before it, and the
    -- corrections are checked where the version is answered again.
    IF NOT EXISTS (
      SELECT 1 FROM public.ledger_expense_versions r
      WHERE r.expense_id = v_r.expense_id AND r.version_no = 1 AND r.group_id = v_l.group_id
        AND r.version_hash = v_r.version_hash AND r.seq < v_version_seq
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
    END IF;
    RETURN public.append_corrected_expense_version(
      p_version, p_corrections, p_expected_last_seq, p_room_id, p_room_bill_ct
    );
  END IF;

  IF p_corrections = '[]'::jsonb THEN
    PERFORM public.assert_ledger_at(v_l.group_id, p_expected_last_seq);
  ELSE
    PERFORM public.correct_payments(v_l.group_id, p_corrections, p_expected_last_seq);
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_expenses e WHERE e.id = v_r.expense_id OR e.client_id = v_r.client_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM public.append_ledger_expense_version(
    v_r.group_id, v_r.expense_id, v_r.version_no, v_r.epoch, v_r.author_generation, v_r.schema_version,
    v_r.lifecycle, v_r.participant_user_ids, v_r.money_ct, v_r.content_ct, v_r.prev_hash, v_r.signature,
    v_r.version_hash, v_r.guest_ids, v_r.client_id, NULL, NULL, NULL, NULL
  );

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

ALTER FUNCTION public.append_refunded_expense_version(jsonb, jsonb, bigint, jsonb, uuid, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.append_refunded_expense_version(jsonb, jsonb, bigint, jsonb, uuid, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.append_refunded_expense_version(jsonb, jsonb, bigint, jsonb, uuid, bytea) FROM anon;
GRANT EXECUTE ON FUNCTION public.append_refunded_expense_version(jsonb, jsonb, bigint, jsonb, uuid, bytea) TO authenticated;
GRANT EXECUTE ON FUNCTION public.append_refunded_expense_version(jsonb, jsonb, bigint, jsonb, uuid, bytea) TO service_role;
