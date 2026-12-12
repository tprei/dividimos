SET lock_timeout = '5s';

-- supersedes: public.join_assignment_room introduced 20260919110003
DROP FUNCTION public.join_assignment_room(uuid, text, text, text);

-- supersedes: public.enter_group_assignment_room introduced 20260926120200
DROP FUNCTION public.enter_group_assignment_room(uuid, text);

-- supersedes: public.validate_assignment_room_receipt introduced 20260919110002
DROP FUNCTION public.validate_assignment_room_receipt(jsonb, jsonb);
