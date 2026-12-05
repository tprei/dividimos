SET lock_timeout = '5s';

CREATE FUNCTION public.try_charge_group_departure(p_group_id uuid, p_actor uuid, p_bucket text)
RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_group_id IS NULL OR p_actor IS NULL
     OR p_bucket IS NULL OR p_bucket NOT IN ('keyring.departure', 'keyring.decline') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.groups
    WHERE id = p_group_id AND rotation_required_at IS NOT NULL
  ) THEN
    RETURN true;
  END IF;

  RETURN public.increment_rate_limit(p_bucket, p_actor::text, 12, 86400);
END;
$$;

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

  IF NOT public.try_charge_group_departure(p_group_id, v_actor, 'keyring.departure') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'departure_rate_limited';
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

  PERFORM public.flag_group_keyring_rotation(p_group_id);

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_ledger_event(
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

  IF NOT public.try_charge_group_departure(p_group_id, v_actor, 'keyring.departure') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'departure_rate_limited';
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

  PERFORM public.flag_group_keyring_rotation(p_group_id);

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_ledger_event(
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
      OR EXISTS (SELECT 1 FROM public.ledger_settlements WHERE group_id = p_group_id);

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

  IF v_kind <> 'dm' AND NOT public.try_charge_group_departure(p_group_id, v_actor, 'keyring.decline') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'decline_rate_limited';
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
    UPDATE public.groups SET dm_closed_at = now(), rotation_required_at = NULL WHERE id = p_group_id;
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

REVOKE ALL ON FUNCTION public.leave_group(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.leave_group(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.remove_member(uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.remove_member(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.decline_invitation(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.decline_invitation(uuid) TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.leave_group(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.leave_group(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.remove_member(uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.remove_member(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.decline_invitation(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.decline_invitation(uuid) TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.decline_invitation(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.decline_invitation(uuid) TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.leave_group(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.leave_group(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.remove_member(uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.remove_member(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.leave_group(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.leave_group(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.remove_member(uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.remove_member(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.decline_invitation(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.decline_invitation(uuid) TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.try_charge_group_departure(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.leave_group(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.leave_group(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.remove_member(uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.remove_member(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.decline_invitation(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.decline_invitation(uuid) TO service_role, authenticated;
