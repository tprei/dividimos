SET lock_timeout = '5s';

-- supersedes: public.get_settlement introduced 20260919060000
DROP FUNCTION public.get_settlement(uuid);

-- supersedes: public.ledger_settlement_json introduced 20260914000800
DROP FUNCTION public.ledger_settlement_json(uuid);

-- supersedes: public.get_shared_spending introduced 20260930120000
DROP FUNCTION public.get_shared_spending(uuid);

-- supersedes: public.record_settlement introduced 20260914001300
DROP FUNCTION public.record_settlement(uuid, uuid, uuid, uuid, integer, boolean);

-- supersedes: public.void_settlement introduced 20260914001300
DROP FUNCTION public.void_settlement(uuid);
