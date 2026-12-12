SET lock_timeout = '5s';

ALTER TABLE public.apple_sign_in_credentials
  VALIDATE CONSTRAINT apple_sign_in_credentials_token_v1;

ALTER TABLE public.push_subscriptions
  VALIDATE CONSTRAINT push_subscriptions_secret_v1;

ALTER TABLE public.push_subscriptions
  VALIDATE CONSTRAINT push_subscriptions_endpoint_digest_length;

ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT push_subscriptions_encrypted_size RESTRICT;
