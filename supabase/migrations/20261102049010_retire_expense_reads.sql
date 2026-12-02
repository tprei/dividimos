SET lock_timeout = '5s';

BEGIN;

LOCK TABLE public.expenses, public.expense_versions, public.settlements, public.guests, public.group_balances, guest_credentials.claim_tokens, public.assignment_rooms, public.group_events, public.users IN ACCESS EXCLUSIVE MODE;
SELECT public.assert_financial_retirement_empty();
-- supersedes: public.get_expense_context(uuid) introduced 20261102046200
DROP FUNCTION public.get_expense_context(uuid);
-- supersedes: public.get_expense(uuid) introduced 20261102041100
DROP FUNCTION public.get_expense(uuid);
-- supersedes: public.ledger_expense_version_json(uuid, integer) introduced 20261102041100
DROP FUNCTION public.ledger_expense_version_json(uuid, integer);
-- supersedes: public.get_group_expenses(uuid, timestamp with time zone, uuid, integer) introduced 20261102047500
DROP FUNCTION public.get_group_expenses(uuid, timestamp with time zone, uuid, integer);
-- supersedes: public.get_my_expenses(timestamp with time zone, uuid, integer) introduced 20261102047500
DROP FUNCTION public.get_my_expenses(timestamp with time zone, uuid, integer);
-- supersedes: public.ledger_expense_summary_json(uuid, uuid) introduced 20261102047500
DROP FUNCTION public.ledger_expense_summary_json(uuid, uuid);
COMMIT;
