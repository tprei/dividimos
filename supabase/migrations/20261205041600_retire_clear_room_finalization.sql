SET lock_timeout = '5s';

-- supersedes: public.finalize_assignment_room introduced 20260919110005
DROP FUNCTION public.finalize_assignment_room(uuid, bigint, jsonb);
