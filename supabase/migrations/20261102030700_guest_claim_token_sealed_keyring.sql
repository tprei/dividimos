-- A claim link into a keyringed group carries the group keyring sealed under
-- a link key that only travels in the URL fragment, the same as an invite
-- link, so whoever claims the guest reads the group at once. The column is
-- nullable because guests of groups without a keyring have nothing to seal.

SET lock_timeout = '5s';

ALTER TABLE guest_credentials.claim_tokens
  ADD COLUMN sealed_keyring bytea;

ALTER TABLE guest_credentials.claim_tokens
  ADD CONSTRAINT claim_tokens_sealed_keyring_size
  CHECK (sealed_keyring IS NULL OR octet_length(sealed_keyring) BETWEEN 1 AND 65536)
  NOT VALID;
