SET lock_timeout = '5s';

ALTER TABLE public.apple_sign_in_credentials
  DROP CONSTRAINT apple_sign_in_credentials_token_format RESTRICT;
