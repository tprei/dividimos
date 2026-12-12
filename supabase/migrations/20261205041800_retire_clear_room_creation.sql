SET lock_timeout = '5s';

-- supersedes: public.create_assignment_room introduced 20260919110002
DROP FUNCTION public.create_assignment_room(uuid, jsonb, jsonb, jsonb, jsonb, text);
