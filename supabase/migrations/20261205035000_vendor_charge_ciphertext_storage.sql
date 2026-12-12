SET lock_timeout = '5s';

ALTER TABLE public.vendor_charges
  ADD COLUMN ct bytea,
  ADD COLUMN account_generation integer;

ALTER TABLE public.vendor_charges
  ADD CONSTRAINT vendor_charges_account_generation_fk
    FOREIGN KEY (user_id, account_generation)
    REFERENCES public.account_keys (user_id, generation) ON DELETE CASCADE
    NOT VALID;
