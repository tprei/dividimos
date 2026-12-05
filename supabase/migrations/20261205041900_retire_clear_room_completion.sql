SET lock_timeout = '5s';

-- supersedes: public.get_assignment_room_completion introduced 20260921120000
DROP FUNCTION public.get_assignment_room_completion(uuid, text);

-- supersedes: public.assignment_room_bill_breakdown introduced 20260919110006
DROP FUNCTION public.assignment_room_bill_breakdown(uuid);
