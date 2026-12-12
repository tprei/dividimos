SET lock_timeout = '5s';

ALTER TABLE public.group_invite_links
  ADD COLUMN sealed_keyring bytea;

ALTER TABLE public.group_invite_links
  ADD CONSTRAINT group_invite_links_sealed_keyring_size
  CHECK (sealed_keyring IS NULL OR octet_length(sealed_keyring) BETWEEN 1 AND 65536)
  NOT VALID;
