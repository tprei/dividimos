SET lock_timeout = '5s';

BEGIN;

LOCK TABLE public.expenses, public.expense_versions, public.settlements, public.guests, public.group_balances, guest_credentials.claim_tokens, public.assignment_rooms, public.group_events, public.users IN ACCESS EXCLUSIVE MODE;
CREATE FUNCTION public.assert_financial_retirement_empty() RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = public, pg_temp AS $guard$
DECLARE
  v_present text[] := array_remove(ARRAY[
    CASE WHEN EXISTS (SELECT 1 FROM public.expenses) THEN 'public.expenses' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.expense_versions) THEN 'public.expense_versions' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.settlements) THEN 'public.settlements' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.guests) THEN 'public.guests' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.group_balances) THEN 'public.group_balances' END,
    CASE WHEN EXISTS (SELECT 1 FROM guest_credentials.claim_tokens) THEN 'guest_credentials.claim_tokens' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.assignment_rooms WHERE expense_id IS NOT NULL AND ledger_expense_id IS NULL)
      THEN 'public.assignment_rooms.expense_id' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.group_events WHERE expense_id IS NOT NULL AND ledger_expense_id IS NULL)
      THEN 'public.group_events.expense_id' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.group_events WHERE settlement_id IS NOT NULL AND ledger_settlement_id IS NULL)
      THEN 'public.group_events.settlement_id' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.users WHERE pix_key_encrypted IS NOT NULL) THEN 'public.users.pix_key_encrypted' END
  ]::text[], NULL);
BEGIN
  IF cardinality(v_present) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'financial_rows_present', DETAIL = array_to_string(v_present, ', ');
  END IF;
END
$guard$;
REVOKE ALL ON FUNCTION public.assert_financial_retirement_empty() FROM PUBLIC, anon, authenticated, service_role;
SELECT public.assert_financial_retirement_empty();
-- supersedes: public.bootstrap_overview_v2() introduced 20261102041000
DROP FUNCTION public.bootstrap_overview_v2();
-- supersedes: public.get_group_overview_v2(uuid) introduced 20261102041000
DROP FUNCTION public.get_group_overview_v2(uuid);
-- supersedes: public.bootstrap_overview() introduced 20261102041000
DROP FUNCTION public.bootstrap_overview();
-- supersedes: public.get_group_overview(uuid) introduced 20261102041000
DROP FUNCTION public.get_group_overview(uuid);
-- supersedes: public.bootstrap() introduced 20261102041000
DROP FUNCTION public.bootstrap();
-- supersedes: public.get_group(uuid) introduced 20261102041000
DROP FUNCTION public.get_group(uuid);
-- supersedes: public.ledger_group_lifecycle_json(uuid, uuid) introduced 20261102048540
DROP FUNCTION public.ledger_group_lifecycle_json(uuid, uuid);
-- supersedes: public.ledger_group_overview_json(uuid, uuid) introduced 20261102048310
DROP FUNCTION public.ledger_group_overview_json(uuid, uuid);
-- supersedes: public.ledger_group_snapshot_json(uuid, uuid) introduced 20261102048540
DROP FUNCTION public.ledger_group_snapshot_json(uuid, uuid);
COMMIT;
