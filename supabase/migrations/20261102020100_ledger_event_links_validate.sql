SET lock_timeout = '5s';

ALTER TABLE public.group_events VALIDATE CONSTRAINT group_events_ledger_expense_fk;
ALTER TABLE public.group_events VALIDATE CONSTRAINT group_events_ledger_settlement_fk;
