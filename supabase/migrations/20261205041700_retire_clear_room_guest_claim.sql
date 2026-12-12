SET lock_timeout = '5s';

-- supersedes: public.claim_assignment_room_guest introduced 20260921120100
DROP FUNCTION public.claim_assignment_room_guest(uuid, text);
