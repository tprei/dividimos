SET lock_timeout = '5s';

ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT push_subscriptions_endpoint_digest_length
  CHECK (pg_catalog.octet_length(endpoint_digest) = 32) NOT VALID;

ALTER TABLE public.apple_sign_in_credentials
  ADD CONSTRAINT apple_sign_in_credentials_token_v1
  CHECK (
    pg_catalog.octet_length(refresh_token_encrypted) <= 2048
    AND refresh_token_encrypted COLLATE pg_catalog."C" ~ '^v1[.][a-z0-9_-]{1,16}[.][A-Za-z0-9_-]{16}[.]([A-Za-z0-9_-]{21}[AQgw]|[A-Za-z0-9_-]{22}[AEIMQUYcgkosw048]|[A-Za-z0-9_-]{24}([A-Za-z0-9_-]{4})*([A-Za-z0-9_-][AQgw]|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048])?)$'
  ) NOT VALID;

ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT push_subscriptions_secret_v1
  CHECK (
    pg_catalog.octet_length(subscription_encrypted) <= 16384
    AND subscription_encrypted COLLATE pg_catalog."C" ~ '^v1[.][a-z0-9_-]{1,16}[.][A-Za-z0-9_-]{16}[.]([A-Za-z0-9_-]{21}[AQgw]|[A-Za-z0-9_-]{22}[AEIMQUYcgkosw048]|[A-Za-z0-9_-]{24}([A-Za-z0-9_-]{4})*([A-Za-z0-9_-][AQgw]|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048])?)$'
  ) NOT VALID;

ALTER TABLE public.vendor_charges VALIDATE CONSTRAINT vendor_charges_sealed_tuple_valid;
