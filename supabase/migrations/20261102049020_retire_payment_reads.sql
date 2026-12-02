SET lock_timeout = '5s';

BEGIN;

LOCK TABLE public.expenses, public.expense_versions, public.settlements, public.guests, public.group_balances, guest_credentials.claim_tokens, public.assignment_rooms, public.group_events, public.users IN ACCESS EXCLUSIVE MODE;
SELECT public.assert_financial_retirement_empty();
-- supersedes: public.get_settlement(uuid) introduced 20261102041100
DROP FUNCTION public.get_settlement(uuid);
-- supersedes: public.ledger_settlement_json(uuid) introduced 20261102041100
DROP FUNCTION public.ledger_settlement_json(uuid);
-- supersedes: public.get_shared_spending(uuid) introduced 20261102048310
DROP FUNCTION public.get_shared_spending(uuid);
COMMIT;
