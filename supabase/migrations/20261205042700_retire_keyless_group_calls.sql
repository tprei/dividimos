SET lock_timeout = '5s';

CREATE UNIQUE INDEX groups_active_dm_pair_idx
  ON public.groups (dm_user_a, dm_user_b)
  WHERE kind = 'dm' AND dm_closed_at IS NULL;

ALTER TABLE public.groups DROP CONSTRAINT groups_dm_user_a_dm_user_b_key;

-- supersedes: public.get_or_create_dm introduced 20260914001000
DROP FUNCTION public.get_or_create_dm(uuid);

-- supersedes: public.create_group introduced 20260914001000
DROP FUNCTION public.create_group(text, uuid[]);

-- supersedes: public.invite_member introduced 20260914001000
DROP FUNCTION public.invite_member(uuid, uuid);

-- supersedes: public.create_invite_link introduced 20260914001100
DROP FUNCTION public.create_invite_link(uuid, timestamptz, integer);

-- supersedes: public.emit_event introduced 20260914000400
DROP FUNCTION public.emit_event(uuid, public.event_kind, uuid, uuid, uuid, uuid, jsonb);
