SET lock_timeout = '5s';

DROP VIEW public.current_expense_participants RESTRICT;

DROP VIEW public.expense_participants_any_status RESTRICT;

ALTER TABLE guest_credentials.claim_tokens DROP CONSTRAINT claim_tokens_guest_id_fkey RESTRICT;

ALTER TABLE public.expenses DROP CONSTRAINT expenses_current_version_fk RESTRICT;

ALTER TABLE public.guests DROP CONSTRAINT guests_claimed_version_fk RESTRICT;

-- supersedes: guest_credentials.claim_tokens introduced 20260914000300
DROP TABLE guest_credentials.claim_tokens RESTRICT;

-- supersedes: public.guests introduced 20260914000200
DROP TABLE public.guests RESTRICT;

-- supersedes: public.expense_versions introduced 20260914000200
DROP TABLE public.expense_versions RESTRICT;

-- supersedes: public.expenses introduced 20260914000200
DROP TABLE public.expenses RESTRICT;

-- supersedes: public.settlements introduced 20260914000300
DROP TABLE public.settlements RESTRICT;

-- supersedes: public.group_balances introduced 20260914000300
DROP TABLE public.group_balances RESTRICT;

-- supersedes: public.users.pix_key_encrypted introduced 20260914000100
ALTER TABLE public.users DROP COLUMN pix_key_encrypted RESTRICT;

-- supersedes: public.users.pix_key_type introduced 20260914000100
ALTER TABLE public.users DROP COLUMN pix_key_type RESTRICT;

-- supersedes: public.users.pix_key_hint introduced 20260914000100
ALTER TABLE public.users DROP COLUMN pix_key_hint RESTRICT;
