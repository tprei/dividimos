-- A payment can name the last fact the device saw, like a correction does, so that it is refused once anything else
-- landed. The 12 and 14 argument versions stay for pages that are still open.

CREATE FUNCTION public.assert_ledger_at(p_group_id uuid, p_expected_last_seq bigint) RETURNS void
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
BEGIN
  IF p_expected_last_seq IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF p_expected_last_seq IS DISTINCT FROM GREATEST(
    (SELECT max(v.seq) FROM public.ledger_expense_versions v WHERE v.group_id = p_group_id),
    (SELECT max(s.seq) FROM public.ledger_settlements s WHERE s.group_id = p_group_id),
    (SELECT max(s.void_seq) FROM public.ledger_settlements s WHERE s.group_id = p_group_id),
    (SELECT max(m.seq) FROM public.ledger_membership_facts m WHERE m.group_id = p_group_id),
    (SELECT max(g.claimed_seq) FROM public.ledger_guests g WHERE g.group_id = p_group_id)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;
END;
$$;

ALTER FUNCTION public.assert_ledger_at(uuid, bigint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.assert_ledger_at(uuid, bigint) FROM PUBLIC;

CREATE FUNCTION public.append_settlement(p_group_id uuid, p_settlement_id uuid, p_operation_id uuid, p_from_kind public.participant_kind, p_from_id uuid, p_to_user_id uuid, p_epoch integer, p_author_generation integer, p_schema_version smallint, p_money_ct bytea, p_signature bytea, p_allow_overpay boolean, p_expected_last_seq bigint, p_bill_ct bytea DEFAULT NULL, p_bill_signature bytea DEFAULT NULL) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
BEGIN
  IF p_group_id IS NULL OR p_operation_id IS NULL OR p_expected_last_seq IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);
  -- A repeat of a payment that is already stored answers the same, whatever landed since.
  IF NOT EXISTS (SELECT 1 FROM public.ledger_settlements WHERE operation_id = p_operation_id) THEN
    PERFORM public.assert_ledger_at(p_group_id, p_expected_last_seq);
  END IF;
  RETURN public.append_settlement(
    p_group_id, p_settlement_id, p_operation_id, p_from_kind, p_from_id, p_to_user_id, p_epoch,
    p_author_generation, p_schema_version, p_money_ct, p_signature, p_allow_overpay, p_bill_ct, p_bill_signature
  );
END;
$$;

ALTER FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean, bigint, bytea, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean, bigint, bytea, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean, bigint, bytea, bytea) FROM anon;
GRANT EXECUTE ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean, bigint, bytea, bytea) TO authenticated;
GRANT EXECUTE ON FUNCTION public.append_settlement(uuid, uuid, uuid, public.participant_kind, uuid, uuid, integer, integer, smallint, bytea, bytea, boolean, bigint, bytea, bytea) TO service_role;
