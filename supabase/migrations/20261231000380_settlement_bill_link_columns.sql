SET lock_timeout = '5s';

ALTER TABLE public.ledger_settlements
  ADD COLUMN bill_ct bytea,
  ADD COLUMN bill_signature bytea;

ALTER TABLE public.ledger_settlements
  ADD CONSTRAINT ledger_settlements_bill_link_check
  CHECK (
    (bill_ct IS NULL AND bill_signature IS NULL)
    OR (
      bill_ct IS NOT NULL AND bill_signature IS NOT NULL
      AND octet_length(bill_ct) BETWEEN 1 AND 256
      AND octet_length(bill_signature) = 64
    )
  ) NOT VALID;
