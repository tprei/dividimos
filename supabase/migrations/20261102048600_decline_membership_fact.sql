-- supersedes: public.decline_invitation(uuid) introduced 20261102030500
-- A decline is a membership fact. Signed bills keep the decliner's share: no payload
-- rewrite, guest conversion, void, or outstanding-balance guard runs, and the ack
-- reports the post-trigger ledger_version with a null event id.
-- A pending DM keeps its pair group whenever any money fact is stored in it, even
-- a guest-only bill that never latched financial_history_shared_at; only an
-- empty pending DM is deleted.
-- The epoch-change trigger retires guest claim tokens only when rotation_required_at
-- first turns non-null, and flag_group_keyring_rotation skips keyless groups, so the
-- decliner's issued tokens are retired here; a closing DM never rotates, so every
-- token in its group is retired too.
CREATE OR REPLACE FUNCTION public.decline_invitation(p_group_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
  v_status public.member_status;
  v_invited_by uuid;
  v_kind public.group_kind;
  v_other_user uuid;
  v_ledger_version bigint;
  v_has_money boolean;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = p_group_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  SELECT status, invited_by INTO v_status, v_invited_by FROM public.group_members
  WHERE group_id = p_group_id AND user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND OR v_status <> 'invited' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_invited';
  END IF;

  SELECT kind, ledger_version,
         CASE WHEN dm_user_a = v_actor THEN dm_user_b ELSE dm_user_a END
    INTO v_kind, v_ledger_version, v_other_user
  FROM public.groups WHERE id = p_group_id;

  IF v_kind = 'dm' THEN
    INSERT INTO public.dm_opt_outs (user_id, other_user_id)
    VALUES (v_actor, v_other_user)
    ON CONFLICT DO NOTHING;

    v_has_money := EXISTS (SELECT 1 FROM public.ledger_expenses WHERE group_id = p_group_id)
      OR EXISTS (SELECT 1 FROM public.ledger_settlements WHERE group_id = p_group_id)
      OR EXISTS (SELECT 1 FROM public.expenses WHERE group_id = p_group_id)
      OR EXISTS (SELECT 1 FROM public.settlements WHERE group_id = p_group_id);

    IF NOT v_has_money THEN
      IF v_invited_by IS NOT NULL THEN
        PERFORM public.broadcast_user(v_invited_by, p_group_id);
      END IF;
      DELETE FROM public.groups WHERE id = p_group_id;
      RETURN jsonb_build_object(
        'groupId', p_group_id, 'ledgerVersion', v_ledger_version, 'eventId', NULL::bigint
      );
    END IF;
  END IF;

  DELETE FROM public.group_members WHERE group_id = p_group_id AND user_id = v_actor;

  INSERT INTO public.group_member_departures (group_id, user_id, departed_at)
  VALUES (p_group_id, v_actor, now())
  ON CONFLICT (group_id, user_id) DO UPDATE SET departed_at = EXCLUDED.departed_at;

  DELETE FROM public.keyring_wraps WHERE group_id = p_group_id AND recipient_id = v_actor;

  UPDATE public.group_invite_links
  SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND created_by = v_actor AND (is_active OR sealed_keyring IS NOT NULL);

  UPDATE guest_credentials.ledger_claim_tokens t
  SET revoked_at = clock_timestamp(), sealed_keyring = NULL, sealed_preview = NULL
  FROM public.ledger_guests g
  WHERE t.guest_id = g.id
    AND g.group_id = p_group_id
    AND t.revoked_at IS NULL
    AND (t.created_by = v_actor OR v_kind = 'dm');

  IF v_kind = 'dm' THEN
    UPDATE public.groups SET dm_closed_at = now() WHERE id = p_group_id;
  ELSE
    PERFORM public.flag_group_keyring_rotation(p_group_id);
  END IF;

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, NULL::bigint);
  IF v_invited_by IS NOT NULL THEN
    PERFORM public.broadcast_user(v_invited_by, p_group_id);
  END IF;

  RETURN jsonb_build_object(
    'groupId', p_group_id, 'ledgerVersion', v_ledger_version, 'eventId', NULL::bigint
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.decline_invitation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decline_invitation(uuid) TO service_role, authenticated;
