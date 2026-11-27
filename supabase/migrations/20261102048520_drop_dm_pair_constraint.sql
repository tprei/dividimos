SET lock_timeout = '5s';

-- Safe only after 20261102048510 moved every ON CONFLICT target to groups_active_dm_pair_idx.
ALTER TABLE public.groups DROP CONSTRAINT groups_dm_user_a_dm_user_b_key;
