-- Group-wide fact order: every ledger fact takes its seq from the group's
-- ledger_version inside the group lock, so seq equals groups.ledger_version
-- right after the bump. Seqs may have gaps; avatar changes and other bumps
-- keep that true. Service-role only: the definer RPCs and the membership
-- trigger run as the table owner and need no grant of their own.

SET lock_timeout = '5s';

CREATE FUNCTION public.next_ledger_seq(p_group_id uuid) RETURNS bigint
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
  UPDATE public.groups SET ledger_version = ledger_version + 1
  WHERE id = p_group_id
  RETURNING ledger_version;
$$;

REVOKE ALL ON FUNCTION public.next_ledger_seq(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_ledger_seq(uuid) TO service_role;
