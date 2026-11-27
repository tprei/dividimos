-- An inactive link can never be opened again, so it keeps no sealed keyring.
-- 20261102048695 clears the rows that would violate this before it lands.

SET lock_timeout = '5s';

ALTER TABLE public.group_invite_links
  ADD CONSTRAINT group_invite_links_inactive_without_keyring
  CHECK (is_active OR sealed_keyring IS NULL)
  NOT VALID;
