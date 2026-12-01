SET lock_timeout = '5s';

ALTER TABLE public.groups
  VALIDATE CONSTRAINT groups_closed_dm_unflagged;
