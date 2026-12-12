SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.retire_closed_bot_group(p_group_id uuid, p_expected_ledger_version bigint)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $function$
BEGIN
  PERFORM public.lock_group(p_group_id);

  -- The caller verifies zero nets from every actor's fold at the expected revision; SQL cannot see amounts.
  IF NOT EXISTS (
    SELECT 1 FROM public.groups g
    JOIN public.group_members gm ON gm.group_id = g.id AND gm.user_id = g.creator_id
    WHERE g.id = p_group_id AND g.ledger_version = p_expected_ledger_version
      AND g.kind = 'group' AND g.current_epoch IS NOT NULL
      AND gm.status = 'accepted' AND gm.archived_at IS NOT NULL
    FOR UPDATE OF gm
  ) OR EXISTS (
    SELECT 1 FROM (
      SELECT user_id FROM public.group_members WHERE group_id = p_group_id
      UNION ALL SELECT user_id FROM public.group_member_departures WHERE group_id = p_group_id
      UNION ALL SELECT user_id FROM public.ledger_membership_facts WHERE group_id = p_group_id
      UNION ALL SELECT author_id FROM public.ledger_expense_versions WHERE group_id = p_group_id
      UNION ALL SELECT author_id FROM public.ledger_settlements WHERE group_id = p_group_id
      UNION ALL SELECT void_author_id FROM public.ledger_settlements WHERE group_id = p_group_id AND void_author_id IS NOT NULL
      UNION ALL SELECT created_by FROM public.group_epochs WHERE group_id = p_group_id
    ) participants
    LEFT JOIN public.users u ON u.id = participants.user_id
    WHERE u.is_bot IS DISTINCT FROM true
  ) OR EXISTS (SELECT 1 FROM public.ledger_guests WHERE group_id = p_group_id) THEN
    RETURN false;
  END IF;

  DELETE FROM public.groups WHERE id = p_group_id;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.retire_closed_bot_group(uuid, bigint) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.retire_closed_bot_group(uuid, bigint) TO service_role;

REVOKE ALL ON FUNCTION public.retire_closed_bot_group(uuid, bigint) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.retire_closed_bot_group(uuid, bigint) TO service_role;

REVOKE ALL ON FUNCTION public.retire_closed_bot_group(uuid, bigint) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.retire_closed_bot_group(uuid, bigint) TO service_role;
