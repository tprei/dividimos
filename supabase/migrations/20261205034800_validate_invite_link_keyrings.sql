SET lock_timeout = '5s';

ALTER TABLE public.group_invite_links
  VALIDATE CONSTRAINT group_invite_links_sealed_keyring_size;
