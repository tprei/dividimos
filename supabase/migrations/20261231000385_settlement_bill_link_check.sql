SET lock_timeout = '5s';

ALTER TABLE public.ledger_settlements
  VALIDATE CONSTRAINT ledger_settlements_bill_link_check;
