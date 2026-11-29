SET lock_timeout = '5s';

ALTER TABLE public.users VALIDATE CONSTRAINT users_pix_ct_bounds;

ALTER TABLE public.group_member_pix VALIDATE CONSTRAINT group_member_pix_ct_bounds;
