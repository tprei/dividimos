SET lock_timeout = '5s';

ALTER TABLE public.groups VALIDATE CONSTRAINT groups_profile_tuple_check;

ALTER TABLE public.groups VALIDATE CONSTRAINT groups_profile_epoch_fkey;

ALTER TABLE public.groups VALIDATE CONSTRAINT groups_profile_create_digest_check;

ALTER TABLE public.groups VALIDATE CONSTRAINT groups_profile_presence_check;

ALTER TABLE public.group_invite_links VALIDATE CONSTRAINT group_invite_links_profile_preview_tuple_check;

ALTER TABLE public.group_invite_links VALIDATE CONSTRAINT group_invite_links_active_preview_check;
