SET lock_timeout = '5s';

ALTER TABLE public.vendor_charges VALIDATE CONSTRAINT vendor_charges_account_generation_fk;

ALTER TABLE public.vendor_charges DROP CONSTRAINT vendor_charges_amount_cents_check;

ALTER TABLE public.vendor_charges DROP CONSTRAINT vendor_charges_description_check;

-- supersedes: public.record_vendor_charge introduced 20260914001500
DROP FUNCTION public.record_vendor_charge(integer, text);

-- supersedes: public.confirm_vendor_charge introduced 20260914001500
DROP FUNCTION public.confirm_vendor_charge(uuid);

-- supersedes: public.cancel_vendor_charge introduced 20260914001500
DROP FUNCTION public.cancel_vendor_charge(uuid);

-- supersedes: public.get_vendor_charges introduced 20260914001500
DROP FUNCTION public.get_vendor_charges(timestamptz, uuid, integer);

-- supersedes: public.vendor_charges.amount_cents introduced 20260914001500
ALTER TABLE public.vendor_charges DROP COLUMN amount_cents;

-- supersedes: public.vendor_charges.description introduced 20260914001500
ALTER TABLE public.vendor_charges DROP COLUMN description;
