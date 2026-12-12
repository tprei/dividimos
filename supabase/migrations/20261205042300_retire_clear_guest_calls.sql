SET lock_timeout = '5s';

-- supersedes: public.claim_guest introduced 20260914001400
DROP FUNCTION public.claim_guest(text);

-- supersedes: public.claim_guest_participant introduced 20260921120100
DROP FUNCTION public.claim_guest_participant(uuid);

-- supersedes: public.resolve_guest_claim_token introduced 20260914001400
DROP FUNCTION public.resolve_guest_claim_token(text);

-- supersedes: public.revoke_guest_claim_token introduced 20260914001400
DROP FUNCTION public.revoke_guest_claim_token(uuid);

-- supersedes: public.create_guest_claim_token introduced 20260914001400
DROP FUNCTION public.create_guest_claim_token(uuid);
