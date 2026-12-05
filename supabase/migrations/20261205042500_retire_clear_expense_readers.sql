SET lock_timeout = '5s';

-- supersedes: public.get_expense_context introduced 20260919110006
DROP FUNCTION public.get_expense_context(uuid);

-- supersedes: public.get_expense introduced 20260914000900
DROP FUNCTION public.get_expense(uuid);

-- supersedes: public.ledger_expense_version_json introduced 20260914000800
DROP FUNCTION public.ledger_expense_version_json(uuid, integer);

-- supersedes: public.get_group_expenses introduced 20260914000900
DROP FUNCTION public.get_group_expenses(uuid, timestamp with time zone, uuid, integer);

-- supersedes: public.get_my_expenses introduced 20260914000900
DROP FUNCTION public.get_my_expenses(timestamp with time zone, uuid, integer);

-- supersedes: public.ledger_expense_summary_json introduced 20260914000800
DROP FUNCTION public.ledger_expense_summary_json(uuid, uuid);
