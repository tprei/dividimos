SET lock_timeout = '5s';

ALTER TABLE public.groups
  VALIDATE CONSTRAINT groups_current_epoch_fkey;

ALTER TABLE public.groups
  ADD CONSTRAINT groups_current_epoch_present CHECK (current_epoch IS NOT NULL) NOT VALID;

ALTER TABLE public.groups
  VALIDATE CONSTRAINT groups_current_epoch_present;

ALTER TABLE public.groups ALTER COLUMN current_epoch SET NOT NULL;
