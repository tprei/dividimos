SET lock_timeout = '5s';

ALTER TABLE public.groups ADD COLUMN dm_closed_at timestamptz NULL;

CREATE UNIQUE INDEX groups_active_dm_pair_idx
  ON public.groups (dm_user_a, dm_user_b)
  WHERE kind = 'dm' AND dm_closed_at IS NULL;
