SET lock_timeout = '5s';

-- supersedes: public.bootstrap_overview_v2 introduced 20260926180300
DROP FUNCTION public.bootstrap_overview_v2();

-- supersedes: public.get_group_overview_v2 introduced 20260926180300
DROP FUNCTION public.get_group_overview_v2(uuid);

-- supersedes: public.bootstrap_overview introduced 20260919071000
DROP FUNCTION public.bootstrap_overview();

-- supersedes: public.get_group_overview introduced 20260919071000
DROP FUNCTION public.get_group_overview(uuid);

-- supersedes: public.bootstrap introduced 20260914000900
DROP FUNCTION public.bootstrap();

-- supersedes: public.get_group introduced 20260914000900
DROP FUNCTION public.get_group(uuid);

-- supersedes: public.ledger_group_lifecycle_json introduced 20260926180300
DROP FUNCTION public.ledger_group_lifecycle_json(uuid, uuid);

-- supersedes: public.ledger_group_overview_json introduced 20260919071000
DROP FUNCTION public.ledger_group_overview_json(uuid, uuid);

-- supersedes: public.ledger_group_snapshot_json introduced 20260914000800
DROP FUNCTION public.ledger_group_snapshot_json(uuid, uuid);
