SET lock_timeout = '5s';

ALTER TABLE public.ledger_expense_versions VALIDATE CONSTRAINT ledger_expense_versions_participant_count;
