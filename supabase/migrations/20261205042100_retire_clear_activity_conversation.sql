SET lock_timeout = '5s';

-- supersedes: public.get_activity introduced 20260914000900
DROP FUNCTION public.get_activity(bigint, integer);

-- supersedes: public.get_conversation introduced 20260914000900
DROP FUNCTION public.get_conversation(uuid, timestamptz, uuid, timestamptz, bigint, integer);

-- supersedes: public.get_conversation_v2 introduced 20260926120400
DROP FUNCTION public.get_conversation_v2(uuid, timestamptz, uuid, timestamptz, bigint, integer);
