SET lock_timeout = '5s';

-- supersedes: public.complete_onboarding introduced 20260914001100
DROP FUNCTION public.complete_onboarding(text, text, text, text, public.pix_key_type);
