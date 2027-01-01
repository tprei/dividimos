-- A claim takes every bill of the guest. An app that only knows links for one bill claims without saying what it showed,
-- so its first claim goes through only while the guest is on nothing else and that bill is still the version the link
-- was made for. Otherwise it answers stale_version, which that page reads as "reload", and the reloaded page shows
-- every bill. Claiming again after it worked answers the same, whatever changed since.

CREATE FUNCTION guest_credentials.redeem_locked_guest_claim(p_token text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
  v_group_id uuid;
  v_claimed_by uuid;
  v_ack jsonb;
BEGIN
  v_token := guest_credentials.lock_ledger_claim_token(p_token);
  IF v_token.guest_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  SELECT g.group_id, g.claimed_by INTO v_group_id, v_claimed_by
  FROM public.ledger_guests g WHERE g.id = v_token.guest_id;
  IF v_claimed_by IS NULL THEN
    IF v_token.sealed_keyring IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;
    RETURN public.claim_ledger_guest_participant(v_token.guest_id);
  END IF;
  IF v_claimed_by IS DISTINCT FROM v_actor THEN
    IF v_token.revoked_at IS NOT NULL OR v_token.expires_at <= clock_timestamp() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'already_claimed';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = v_group_id AND gm.user_id = v_actor AND gm.status = 'accepted'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  SELECT jsonb_build_object(
    'groupId', g.group_id, 'expenseId', ev.ledger_expense_id, 'ledgerVersion', g.claimed_seq, 'eventId', ev.id
  ) INTO v_ack
  FROM public.ledger_guests g
  JOIN public.group_events ev ON ev.group_id = g.group_id AND ev.kind = 'guest_claimed' AND ev.ledger_seq = g.claimed_seq
  WHERE g.id = v_token.guest_id;
  IF v_ack IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  RETURN v_ack;
END;
$$;

ALTER FUNCTION guest_credentials.redeem_locked_guest_claim(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION guest_credentials.redeem_locked_guest_claim(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.redeem_ledger_guest_claim(p_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
BEGIN
  PERFORM public.current_user_id();
  v_token := guest_credentials.lock_ledger_claim_token(p_token);
  IF EXISTS (SELECT 1 FROM public.ledger_guests g WHERE g.id = v_token.guest_id AND g.claimed_by IS NULL)
     AND (
       (SELECT count(*) FROM guest_credentials.ledger_guest_bills(v_token.guest_id)) <> 1
       OR v_token.expense_version_no IS DISTINCT FROM guest_credentials.ledger_guest_first_bill_version(v_token.guest_id)
     ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;
  RETURN guest_credentials.redeem_locked_guest_claim(p_token);
END;
$$;

ALTER FUNCTION public.redeem_ledger_guest_claim(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_ledger_guest_claim(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_ledger_guest_claim(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.redeem_ledger_guest_claim(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.redeem_ledger_guest_claim(p_token text, p_shown_at_seq bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
BEGIN
  PERFORM public.current_user_id();
  IF p_shown_at_seq IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_token := guest_credentials.lock_ledger_claim_token(p_token);
  IF EXISTS (SELECT 1 FROM public.ledger_guests g WHERE g.id = v_token.guest_id AND g.claimed_by IS NULL)
     AND guest_credentials.ledger_guest_changed_at_seq(v_token.guest_id) IS DISTINCT FROM p_shown_at_seq THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;
  RETURN guest_credentials.redeem_locked_guest_claim(p_token);
END;
$$;

ALTER FUNCTION public.redeem_ledger_guest_claim(text, bigint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_ledger_guest_claim(text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_ledger_guest_claim(text, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.redeem_ledger_guest_claim(text, bigint) TO authenticated;
