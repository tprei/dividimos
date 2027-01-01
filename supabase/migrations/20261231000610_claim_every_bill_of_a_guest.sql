-- Claiming a guest takes every active bill that lists them, so what one bill used to decide is now asked of all of them:
-- the person cannot be on any of those bills already, nor blocked by anybody who created one.

-- Where a guest stands: their group, the bill that changed last among the active ones that list them, and everyone with
-- an account on any of those bills. No row once no active bill lists them.
CREATE OR REPLACE FUNCTION guest_credentials.ledger_guest_routing(p_guest_id uuid)
  RETURNS TABLE(group_id uuid, group_creator_id uuid, expense_id uuid, expense_creator_id uuid, expense_version_no integer, claimed_by uuid, keyring_epoch integer, participant_user_ids uuid[])
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT grp.id, grp.creator_id, latest.expense_id, latest.creator_id, latest.version_no,
    g.claimed_by, grp.current_epoch,
    ARRAY(
      SELECT DISTINCT a.id
      FROM guest_credentials.ledger_guest_bills(g.id) b
      CROSS JOIN LATERAL unnest(guest_credentials.ledger_bill_accounts(b.participant_user_ids, b.guest_ids)) AS a(id)
    )
  FROM public.ledger_guests g
  JOIN public.groups grp ON grp.id = g.group_id
  CROSS JOIN LATERAL (
    SELECT b.expense_id, b.creator_id, b.version_no
    FROM guest_credentials.ledger_guest_bills(g.id) b
    ORDER BY b.seq DESC
    LIMIT 1
  ) latest
  WHERE g.id = p_guest_id
$$;

ALTER FUNCTION guest_credentials.ledger_guest_routing(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION guest_credentials.ledger_guest_routing(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.claim_ledger_guest_participant(p_guest_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group_id uuid;
  v_route record;
  v_seq bigint;
  v_event_id bigint;
BEGIN
  SELECT group_id INTO v_group_id FROM public.ledger_guests WHERE id = p_guest_id;
  IF v_group_id IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token'; END IF;
  PERFORM public.lock_group(v_group_id);
  PERFORM 1 FROM public.ledger_guests WHERE id = p_guest_id AND group_id = v_group_id FOR UPDATE;
  SELECT r.* INTO v_route FROM guest_credentials.ledger_guest_routing(p_guest_id) r;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  IF v_route.claimed_by IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'already_claimed';
  END IF;
  IF v_actor = ANY (v_route.participant_user_ids) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'already_participant';
  END IF;
  PERFORM public.assert_dm_pair_allowed(v_group_id, v_actor);
  PERFORM public.assert_dm_open(v_group_id);
  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions WHERE group_id = v_group_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.account_keys WHERE user_id = v_actor AND superseded_at IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;
  PERFORM public.assert_user_contact_allowed(v_actor, creators.id)
  FROM (
    SELECT v_route.group_creator_id AS id
    UNION
    SELECT b.creator_id FROM guest_credentials.ledger_guest_bills(p_guest_id) b
    ORDER BY id
  ) creators;

  INSERT INTO public.group_members AS gm (group_id, user_id, status, accepted_at)
  VALUES (v_group_id, v_actor, 'accepted', now())
  ON CONFLICT (group_id, user_id) DO UPDATE SET status = 'accepted', accepted_at = COALESCE(gm.accepted_at, now())
    WHERE gm.status <> 'accepted';
  UPDATE public.groups SET financial_history_shared_at = now()
  WHERE id = v_group_id AND financial_history_shared_at IS NULL;

  v_seq := public.next_ledger_seq(v_group_id);
  UPDATE public.ledger_guests SET claimed_by = v_actor, claimed_at = clock_timestamp(), claimed_seq = v_seq
  WHERE id = p_guest_id;

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_expense_id, ledger_seq, subject_user_id, payload)
  VALUES (v_group_id, v_actor, 'guest_claimed', v_route.expense_id, v_seq, v_actor, jsonb_build_object('guestId', p_guest_id))
  RETURNING id INTO v_event_id;
  PERFORM public.broadcast_group(v_group_id, v_seq, v_event_id);
  RETURN jsonb_build_object('groupId', v_group_id, 'expenseId', v_route.expense_id, 'ledgerVersion', v_seq, 'eventId', v_event_id);
END;
$$;

ALTER FUNCTION public.claim_ledger_guest_participant(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_ledger_guest_participant(uuid) FROM PUBLIC;
