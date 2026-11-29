SET lock_timeout = '5s';

-- Preexisting rows have no mirror; any encrypted override fails closed.
-- New appends must supply the mirror explicitly.
ALTER TABLE public.ledger_settlements
  ADD COLUMN allow_overpay boolean NOT NULL DEFAULT false;

ALTER TABLE public.ledger_settlements
  ALTER COLUMN allow_overpay DROP DEFAULT;
