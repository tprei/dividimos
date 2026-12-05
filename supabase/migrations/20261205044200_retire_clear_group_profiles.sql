SET lock_timeout = '5s';

-- supersedes: public.preview_invite_link introduced 20260914001100
DROP FUNCTION public.preview_invite_link(text) RESTRICT;

-- supersedes: public.set_group_avatar introduced 20260919080000
DROP FUNCTION public.set_group_avatar(uuid, uuid, text, uuid) RESTRICT;

-- supersedes: public.get_group_avatar introduced 20260919080000
DROP FUNCTION public.get_group_avatar(uuid) RESTRICT;

ALTER TABLE public.groups DROP CONSTRAINT groups_check;

ALTER TABLE public.groups DROP CONSTRAINT groups_avatar_exclusive_check;

ALTER TABLE public.groups DROP CONSTRAINT groups_avatar_emoji_check;

ALTER TABLE public.groups DROP CONSTRAINT groups_dm_no_avatar_check;

-- supersedes: public.groups.name introduced 20260914000100
ALTER TABLE public.groups DROP COLUMN name RESTRICT;

-- supersedes: public.groups.avatar_emoji introduced 20260919070000
ALTER TABLE public.groups DROP COLUMN avatar_emoji RESTRICT;

-- supersedes: public.groups.avatar_photo_id introduced 20260919070000
ALTER TABLE public.groups DROP COLUMN avatar_photo_id RESTRICT;
