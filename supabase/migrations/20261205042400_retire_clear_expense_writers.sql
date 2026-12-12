SET lock_timeout = '5s';

-- supersedes: public.create_expense_with_group introduced 20260914001200
DROP FUNCTION public.create_expense_with_group(uuid, text, uuid[], date, text, text, public.expense_type, integer, integer, integer, jsonb, text);

-- supersedes: public.create_expense introduced 20260914001200
DROP FUNCTION public.create_expense(uuid, uuid, date, text, text, public.expense_type, integer, integer, integer, jsonb, text);

-- supersedes: public.edit_expense introduced 20260914001200
DROP FUNCTION public.edit_expense(uuid, integer, date, text, text, public.expense_type, integer, integer, integer, jsonb);

-- supersedes: public.delete_expense introduced 20260914001200
DROP FUNCTION public.delete_expense(uuid);

-- supersedes: public.restore_expense introduced 20260914001200
DROP FUNCTION public.restore_expense(uuid);
