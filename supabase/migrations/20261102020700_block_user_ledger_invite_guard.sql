-- A blocking user keeps an incoming invitation while the invitee is named on
-- an encrypted bill in that group: participant_user_ids route push, decline
-- enforcement and former-member freezes, so deleting the invite would turn
-- someone who owes or is owed money into a departed non-member. Replaces the
-- previous definition with that guard added to the invite-deletion filter.

SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.block_user(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();
  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF NOT public.increment_rate_limit('user_blocks', v_actor::text, 30, 3600) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'block_rate_limited';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id AND onboarded) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  PERFORM 1 FROM public.users WHERE id = v_actor FOR NO KEY UPDATE;
  INSERT INTO public.user_blocks(blocker_id, blocked_id) VALUES (v_actor, p_user_id)
  ON CONFLICT (blocker_id, blocked_id) DO NOTHING;

  DELETE FROM public.group_members gm
  WHERE gm.user_id = v_actor
    AND gm.invited_by = p_user_id
    AND gm.status = 'invited'
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = gm.group_id AND g.kind = 'group'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.group_balances gb
      WHERE gb.group_id = gm.group_id AND gb.kind = 'user' AND gb.participant_id = v_actor
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.current_expense_participants cep
      JOIN public.expenses e ON e.id = cep.expense_id
      WHERE e.group_id = gm.group_id AND cep.user_id = v_actor
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.ledger_expense_versions lev
      WHERE lev.group_id = gm.group_id AND v_actor = ANY (lev.participant_user_ids)
    );

  PERFORM realtime.send('{}'::jsonb, 'blocks_changed', 'user:' || v_actor::text, true);
  RETURN public.get_user_blocks();
END;
$function$;

REVOKE ALL ON FUNCTION public.block_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.block_user(uuid) TO authenticated, service_role;
