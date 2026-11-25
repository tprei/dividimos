SET lock_timeout = '5s';

ALTER TABLE guest_credentials.claim_tokens
  VALIDATE CONSTRAINT claim_tokens_sealed_keyring_size;
