-- Invite links carry the group keyring sealed under the link key so a joiner
-- can open the group before belonging to it. The column is nullable because
-- groups without a keyring have nothing to seal; links created on those keep
-- working until the ledger cutover deletes the plaintext path.

SET lock_timeout = '5s';

ALTER TABLE public.group_invite_links
  ADD COLUMN sealed_keyring bytea;

ALTER TABLE public.group_invite_links
  ADD CONSTRAINT group_invite_links_sealed_keyring_size
  CHECK (sealed_keyring IS NULL OR octet_length(sealed_keyring) BETWEEN 1 AND 65536)
  NOT VALID;
