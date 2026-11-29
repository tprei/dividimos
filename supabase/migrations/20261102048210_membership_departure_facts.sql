-- supersedes: public.leave_group(uuid) introduced 20261102030500
-- supersedes: public.remove_member(uuid, uuid) introduced 20261102030500
-- supersedes: public.block_user(uuid) introduced 20261102030500
-- Departures never consult balances. The server cannot read them; a member
-- who leaves with a nonzero net keeps it frozen in every peer's verified
-- history, and clients warn from their own fold before asking. A departure
-- deletes the member's wraps for the group and kills the links they minted
-- along with the sealed keyrings inside them; flagging the rotation retires
-- every encrypted guest claim token through the epoch-change trigger. Acks
-- report the ledger version after the departure fact.
CREATE OR REPLACE FUNCTION public.leave_group(p_group_id uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_kind public.group_kind;
  v_ledger_version bigint;
  v_event_id bigint;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT kind INTO v_kind FROM public.groups WHERE id = p_group_id;
  IF v_kind = 'dm' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cannot_leave_dm';
  END IF;

  DELETE FROM public.group_members
  WHERE group_id = p_group_id AND user_id = v_actor;

  INSERT INTO public.group_member_departures (group_id, user_id, departed_at)
  VALUES (p_group_id, v_actor, now())
  ON CONFLICT (group_id, user_id)
  DO UPDATE SET departed_at = EXCLUDED.departed_at;

  DELETE FROM public.keyring_wraps
  WHERE group_id = p_group_id AND recipient_id = v_actor;

  UPDATE public.group_invite_links
  SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND created_by = v_actor
    AND (is_active OR sealed_keyring IS NOT NULL);

  DELETE FROM guest_credentials.claim_tokens ct
  USING public.guests g, public.expenses e
  WHERE ct.created_by = v_actor
    AND ct.guest_id = g.id
    AND g.expense_id = e.id
    AND e.group_id = p_group_id;

  PERFORM public.flag_group_keyring_rotation(p_group_id);

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_event(
    p_group_id,
    'member_left',
    v_actor,
    p_subject_user_id => v_actor,
    p_payload => '{}'::jsonb
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.leave_group(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.leave_group(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.remove_member(p_group_id uuid, p_user_id uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_creator_id uuid;
  v_kind public.group_kind;
  v_ledger_version bigint;
  v_event_id bigint;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);

  SELECT creator_id, kind INTO v_creator_id, v_kind FROM public.groups WHERE id = p_group_id;
  IF v_creator_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_creator';
  END IF;

  PERFORM public.assert_member(p_group_id, v_actor);

  IF p_user_id = v_creator_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM 1 FROM public.group_members
  WHERE group_id = p_group_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  IF v_kind = 'dm' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cannot_leave_dm';
  END IF;

  DELETE FROM public.group_members
  WHERE group_id = p_group_id AND user_id = p_user_id;

  INSERT INTO public.group_member_exclusions (group_id, user_id, excluded_by, excluded_at)
  VALUES (p_group_id, p_user_id, v_actor, now())
  ON CONFLICT (group_id, user_id)
  DO UPDATE SET excluded_by = EXCLUDED.excluded_by,
                excluded_at = EXCLUDED.excluded_at;

  INSERT INTO public.group_member_departures (group_id, user_id, departed_at)
  VALUES (p_group_id, p_user_id, now())
  ON CONFLICT (group_id, user_id)
  DO UPDATE SET departed_at = EXCLUDED.departed_at;

  DELETE FROM public.keyring_wraps
  WHERE group_id = p_group_id AND recipient_id = p_user_id;

  UPDATE public.group_invite_links
  SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND created_by = p_user_id
    AND (is_active OR sealed_keyring IS NOT NULL);

  DELETE FROM guest_credentials.claim_tokens ct
  USING public.guests g, public.expenses e
  WHERE ct.created_by = p_user_id
    AND ct.guest_id = g.id
    AND g.expense_id = e.id
    AND e.group_id = p_group_id;

  PERFORM public.flag_group_keyring_rotation(p_group_id);

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_event(
    p_group_id,
    'member_removed',
    v_actor,
    p_subject_user_id => p_user_id,
    p_payload => '{}'::jsonb
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.remove_member(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_member(uuid, uuid) TO authenticated;

-- A block drops the blocker's own pending invitations from the blocked
-- inviter, except where the blocker is routed into an encrypted expense:
-- that invitation is what lets the blocker read and settle it.
CREATE OR REPLACE FUNCTION public.block_user(p_user_id uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_dropped_groups uuid[];
  v_candidate_groups uuid[];
  v_candidate_group uuid;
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
  FOREACH v_candidate_group IN ARRAY v_candidate_groups LOOP
    PERFORM public.lock_group(v_candidate_group);
  END LOOP;

  WITH dropped AS (
    DELETE FROM public.group_members gm
    WHERE gm.user_id = v_actor
      AND gm.invited_by = p_user_id
      AND gm.status = 'invited'
      AND EXISTS (
        SELECT 1 FROM public.groups g
        WHERE g.id = gm.group_id AND g.kind = 'group'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.ledger_expense_versions lev
        WHERE lev.group_id = gm.group_id AND v_actor = ANY (lev.participant_user_ids)
      )
    RETURNING gm.group_id
  )
  SELECT COALESCE(array_agg(DISTINCT dropped.group_id), ARRAY[]::uuid[]) INTO v_dropped_groups
  FROM dropped;

  DELETE FROM public.keyring_wraps
  WHERE recipient_id = v_actor AND group_id = ANY (v_dropped_groups);

  PERFORM public.flag_group_keyring_rotation(dropped_group_id)
  FROM unnest(v_dropped_groups) AS dropped_group_id;

  PERFORM realtime.send('{}'::jsonb, 'blocks_changed', 'user:' || v_actor::text, true);
  RETURN public.get_user_blocks();
END;
$$;

REVOKE ALL ON FUNCTION public.block_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.block_user(uuid) TO authenticated, service_role;
