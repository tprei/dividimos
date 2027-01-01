-- A link made to show every bill is only read by a page that says how far it saw, so the token alone claims nothing
-- new through it. Claiming again after it worked answers the same.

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
       v_token.preview_schema = 3
       OR (SELECT count(*) FROM guest_credentials.ledger_guest_bills(v_token.guest_id)) <> 1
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
