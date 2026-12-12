SET lock_timeout = '5s';

DROP TRIGGER assignment_room_expense_realtime ON public.expenses RESTRICT;

-- supersedes: public.invalidate_assignment_room_expense introduced 20260921120200
DROP FUNCTION public.invalidate_assignment_room_expense();

-- supersedes: public.assignment_room_expense_payload introduced 20260919110005
DROP FUNCTION public.assignment_room_expense_payload(uuid, uuid, jsonb);

-- supersedes: public.resolve_expense_participants introduced 20260914000600
DROP FUNCTION public.resolve_expense_participants(uuid, jsonb);

-- supersedes: public.expense_change_summary introduced 20260914000600
DROP FUNCTION public.expense_change_summary(uuid, integer, integer);

-- supersedes: public.effective_expense_payload introduced 20260914000600
DROP FUNCTION public.effective_expense_payload(uuid, integer);

-- supersedes: public.validate_expense_payload introduced 20260914000500
DROP FUNCTION public.validate_expense_payload(jsonb, public.expense_type, integer, integer, integer);

-- supersedes: public.lock_receipt_key introduced 20260914000400
DROP FUNCTION public.lock_receipt_key(uuid, text);

-- supersedes: public.recompute_group_balances introduced 20260914000400
DROP FUNCTION public.recompute_group_balances(uuid);

-- supersedes: public.group_pairwise_edges introduced 20260914000700
DROP FUNCTION public.group_pairwise_edges(uuid);

-- supersedes: public.group_transfers introduced 20260914000700
DROP FUNCTION public.group_transfers(uuid);

-- supersedes: public.pairwise_from_nets introduced 20260914000700
DROP FUNCTION public.pairwise_from_nets(public.participant_kind[], uuid[], bigint[]);

-- supersedes: public.is_former_member introduced 20261001100100
DROP FUNCTION public.is_former_member(uuid, uuid);
