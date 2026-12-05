SET lock_timeout = '5s';

ALTER TABLE public.group_invite_links
  VALIDATE CONSTRAINT group_invite_links_inactive_without_keyring;

CREATE OR REPLACE FUNCTION public.block_user(p_user_id uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_candidate_groups uuid[];
  v_dropping_groups uuid[];
  v_group_id uuid;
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
  INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES (v_actor, p_user_id)
  ON CONFLICT (blocker_id, blocked_id) DO NOTHING;

  SELECT COALESCE(array_agg(DISTINCT gm.group_id ORDER BY gm.group_id), ARRAY[]::uuid[]) INTO v_candidate_groups
  FROM public.group_members gm
  WHERE gm.user_id = v_actor AND gm.invited_by = p_user_id AND gm.status = 'invited';
  FOREACH v_group_id IN ARRAY v_candidate_groups LOOP
    PERFORM public.lock_group(v_group_id);
  END LOOP;

  SELECT COALESCE(array_agg(gm.group_id ORDER BY gm.group_id), ARRAY[]::uuid[]) INTO v_dropping_groups
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id
  WHERE gm.group_id = ANY (v_candidate_groups)
    AND gm.user_id = v_actor
    AND gm.invited_by = p_user_id
    AND gm.status = 'invited'
    AND g.kind = 'group'
    AND NOT EXISTS (
      SELECT 1
      FROM public.ledger_expense_versions lev
      WHERE lev.group_id = gm.group_id AND v_actor = ANY (lev.participant_user_ids)
    );

  FOREACH v_group_id IN ARRAY v_dropping_groups LOOP
    CONTINUE WHEN NOT public.try_charge_group_departure(v_group_id, v_actor, 'keyring.decline');
    DELETE FROM public.group_members
    WHERE group_id = v_group_id AND user_id = v_actor;
    DELETE FROM public.keyring_wraps
    WHERE group_id = v_group_id AND recipient_id = v_actor;
    PERFORM public.flag_group_keyring_rotation(v_group_id);
  END LOOP;

  PERFORM realtime.send('{}'::jsonb, 'blocks_changed', 'user:' || v_actor::text, true);
  RETURN public.get_user_blocks();
END;
$$;

REVOKE ALL ON FUNCTION public.block_user(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.block_user(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.block_user(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.block_user(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.block_user(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.block_user(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.block_user(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.block_user(uuid) TO authenticated, service_role;
