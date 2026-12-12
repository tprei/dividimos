SET lock_timeout = '5s';

ALTER TABLE public.vendor_charges
  ADD CONSTRAINT vendor_charges_sealed_tuple_valid CHECK (
    ct IS NOT NULL AND account_generation IS NOT NULL
    AND account_generation >= 1
    AND octet_length(ct) BETWEEN 29 AND 1024
  ) NOT VALID;
