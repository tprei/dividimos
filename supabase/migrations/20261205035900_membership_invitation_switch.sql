SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.accept_invitation(p_group_id uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_status public.member_status;
  v_ledger_version bigint;
  v_event_id bigint;
  v_invited_by uuid;
  v_creator uuid;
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

  PERFORM public.assert_user_contact_allowed(v_actor, v_invited_by);

  SELECT creator_id INTO v_creator FROM public.groups WHERE id = p_group_id;
  PERFORM public.assert_user_contact_allowed(v_actor, v_creator);

  UPDATE public.group_members
  SET status = 'accepted', accepted_at = now()
  WHERE group_id = p_group_id AND user_id = v_actor;

  UPDATE public.groups
  SET financial_history_shared_at = now()
  WHERE id = p_group_id
    AND financial_history_shared_at IS NULL
    AND (EXISTS (SELECT 1 FROM public.ledger_expenses WHERE group_id = p_group_id)
         OR EXISTS (SELECT 1 FROM public.ledger_settlements WHERE group_id = p_group_id));

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_ledger_event(
    p_group_id,
    'member_joined',
    v_actor,
    p_subject_user_id => v_actor,
    p_payload => '{}'::jsonb
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);
  IF v_invited_by IS NOT NULL THEN
    PERFORM public.broadcast_user(v_invited_by, p_group_id);
  END IF;

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.join_via_link(p_token text) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_link RECORD;
  v_status public.member_status;
  v_ledger_version bigint;
  v_event_id bigint;
  v_creator uuid;
  v_exhausted boolean;
BEGIN
  v_actor := public.current_user_id();

  IF p_token IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_link';
  END IF;

  SELECT * INTO v_link FROM public.group_invite_links WHERE token = p_token;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_link';
  END IF;

  PERFORM public.lock_group(v_link.group_id);

  SELECT * INTO v_link FROM public.group_invite_links WHERE id = v_link.id FOR UPDATE;

  IF NOT v_link.is_active
     OR (v_link.expires_at IS NOT NULL AND v_link.expires_at <= now())
     OR (v_link.max_uses IS NOT NULL AND v_link.use_count >= v_link.max_uses)
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_link';
  END IF;

  PERFORM public.assert_dm_pair_allowed(v_link.group_id, v_actor);

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = v_link.group_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  SELECT status INTO v_status FROM public.group_members
  WHERE group_id = v_link.group_id AND user_id = v_actor
  FOR UPDATE;

  IF FOUND AND v_status = 'accepted' THEN
    SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = v_link.group_id;
    RETURN jsonb_build_object(
      'groupId', v_link.group_id,
      'ledgerVersion', v_ledger_version,
      'eventId', NULL
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.groups g
    WHERE g.id = v_link.group_id AND g.current_epoch IS NOT NULL
  ) AND NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, v_link.created_by);

  SELECT creator_id INTO v_creator FROM public.groups WHERE id = v_link.group_id;
  PERFORM public.assert_user_contact_allowed(v_actor, v_creator);

  v_exhausted := v_link.max_uses IS NOT NULL AND v_link.use_count + 1 >= v_link.max_uses;

  UPDATE public.group_invite_links
  SET use_count = use_count + 1,
      is_active = is_active AND NOT v_exhausted,
      sealed_keyring = CASE WHEN v_exhausted THEN NULL ELSE sealed_keyring END
  WHERE id = v_link.id;

  IF v_status = 'invited' THEN
    UPDATE public.group_members
    SET status = 'accepted', accepted_at = now()
    WHERE group_id = v_link.group_id AND user_id = v_actor;
  ELSE
    INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
    VALUES (v_link.group_id, v_actor, 'accepted', now());
  END IF;

  UPDATE public.groups
  SET financial_history_shared_at = now()
  WHERE id = v_link.group_id
    AND financial_history_shared_at IS NULL
    AND (EXISTS (SELECT 1 FROM public.ledger_expenses WHERE group_id = v_link.group_id)
         OR EXISTS (SELECT 1 FROM public.ledger_settlements WHERE group_id = v_link.group_id));

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = v_link.group_id;

  v_event_id := public.emit_ledger_event(
    v_link.group_id,
    'member_joined',
    v_actor,
    p_subject_user_id => v_actor,
    p_payload => '{}'::jsonb
  );

  PERFORM public.broadcast_group(v_link.group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'groupId', v_link.group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.join_via_link(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.join_via_link(text) TO authenticated;

REVOKE ALL ON FUNCTION public.invite_member(uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.invite_member(uuid, uuid, jsonb)
  TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.accept_invitation(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.accept_invitation(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.join_via_link(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.join_via_link(text) TO authenticated;
