CREATE FUNCTION guest_credentials.ledger_guest_route(p_guest_id uuid)
RETURNS TABLE (
  group_id uuid, group_name text, group_creator_id uuid, expense_id uuid, expense_creator_id uuid,
  expense_version_no integer, claimed_by uuid, keyring_epoch integer, participant_user_ids uuid[]
)
  LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT grp.id, grp.name, grp.creator_id, e.id, e.creator_id, v.version_no,
    g.claimed_by, grp.current_epoch, v.participant_user_ids
  FROM public.ledger_guests g
  JOIN public.groups grp ON grp.id = g.group_id
  JOIN public.ledger_expenses e ON e.id = g.created_in_expense_id AND e.group_id = grp.id
  JOIN public.ledger_expense_versions v ON v.expense_id = e.id AND v.version_no = e.current_version_no
    AND v.group_id = grp.id AND v.lifecycle = 'active'
  WHERE g.id = p_guest_id AND e.status = 'active' AND g.id = ANY (v.guest_ids)
$$;
REVOKE ALL ON FUNCTION guest_credentials.ledger_guest_route(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION guest_credentials.lock_ledger_claim_token(p_token text)
RETURNS guest_credentials.ledger_claim_tokens
  LANGUAGE plpgsql VOLATILE SET search_path = ''
AS $$
DECLARE
  v_digest bytea;
  v_guest_id uuid;
  v_group_id uuid;
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
BEGIN
  IF p_token IS NULL OR length(p_token) <> 48 OR p_token !~ '^gst1_[A-Za-z0-9_-]{43}$' THEN
    RETURN NULL;
  END IF;
  v_digest := extensions.digest(convert_to(p_token, 'utf8'), 'sha256');
  SELECT t.guest_id, g.group_id INTO v_guest_id, v_group_id
  FROM guest_credentials.ledger_claim_tokens t JOIN public.ledger_guests g ON g.id = t.guest_id
  WHERE t.token_digest = v_digest;
  IF NOT FOUND THEN RETURN NULL; END IF;

  PERFORM 1 FROM public.groups WHERE id = v_group_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.ledger_guests WHERE id = v_guest_id AND group_id = v_group_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT t.* INTO v_token FROM guest_credentials.ledger_claim_tokens t
  WHERE t.guest_id = v_guest_id AND t.token_digest = v_digest FOR UPDATE;
  IF NOT FOUND OR v_token.revoked_at IS NOT NULL THEN RETURN NULL; END IF;

  IF v_token.expires_at <= clock_timestamp() OR NOT EXISTS (
    SELECT 1 FROM guest_credentials.ledger_guest_route(v_guest_id) r
    JOIN public.groups grp ON grp.id = r.group_id AND grp.rotation_required_at IS NULL
    JOIN public.group_members gm ON gm.group_id = grp.id AND gm.user_id = v_token.created_by AND gm.status = 'accepted'
    WHERE r.expense_version_no = v_token.expense_version_no AND r.keyring_epoch = v_token.keyring_epoch
  ) THEN
    UPDATE guest_credentials.ledger_claim_tokens
    SET revoked_at = clock_timestamp(), sealed_keyring = NULL, sealed_preview = NULL
    WHERE guest_id = v_guest_id;
    RETURN NULL;
  END IF;
  RETURN v_token;
END;
$$;
REVOKE ALL ON FUNCTION guest_credentials.lock_ledger_claim_token(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.issue_ledger_guest_claim(
  p_guest_id uuid, p_sealed_keyring bytea, p_sealed_preview bytea, p_expected_version_no integer, p_current_epoch integer
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group_id uuid;
  v_route record;
  v_token text;
  v_now timestamptz;
  v_expires_at timestamptz;
BEGIN
  SELECT group_id INTO v_group_id FROM public.ledger_guests WHERE id = p_guest_id;
  PERFORM public.assert_member(v_group_id, v_actor);
  PERFORM public.lock_group(v_group_id);
  PERFORM public.assert_member(v_group_id, v_actor);
  PERFORM 1 FROM public.ledger_guests WHERE id = p_guest_id AND group_id = v_group_id FOR UPDATE;

  SELECT r.* INTO v_route FROM guest_credentials.ledger_guest_route(p_guest_id) r;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_not_found';
  END IF;
  IF v_route.claimed_by IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_already_claimed';
  END IF;
  IF p_sealed_keyring IS NULL OR octet_length(p_sealed_keyring) NOT BETWEEN 1 AND 65536
     OR p_sealed_preview IS NULL OR octet_length(p_sealed_preview) NOT BETWEEN 1 AND 4096 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF EXISTS (SELECT 1 FROM public.groups WHERE id = v_group_id AND rotation_required_at IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;
  IF v_route.keyring_epoch IS NULL OR v_route.keyring_epoch IS DISTINCT FROM p_current_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;
  IF v_route.expense_version_no IS DISTINCT FROM p_expected_version_no THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  v_now := clock_timestamp();
  v_expires_at := v_now + interval '7 days';
  v_token := 'gst1_' || rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  INSERT INTO guest_credentials.ledger_claim_tokens AS t (
    guest_id, token_digest, generation, expires_at, created_at, created_by,
    expense_version_no, keyring_epoch, sealed_keyring, sealed_preview
  ) VALUES (
    p_guest_id, extensions.digest(convert_to(v_token, 'utf8'), 'sha256'), 1, v_expires_at, v_now, v_actor,
    p_expected_version_no, p_current_epoch, p_sealed_keyring, p_sealed_preview
  ) ON CONFLICT (guest_id) DO UPDATE SET
    token_digest = EXCLUDED.token_digest, generation = t.generation + 1, expires_at = EXCLUDED.expires_at,
    created_at = EXCLUDED.created_at, created_by = EXCLUDED.created_by,
    expense_version_no = EXCLUDED.expense_version_no, keyring_epoch = EXCLUDED.keyring_epoch,
    sealed_keyring = EXCLUDED.sealed_keyring, sealed_preview = EXCLUDED.sealed_preview, revoked_at = NULL;
  RETURN jsonb_build_object('token', v_token, 'expiresAt', v_expires_at);
END;
$$;
REVOKE ALL ON FUNCTION public.issue_ledger_guest_claim(uuid, bytea, bytea, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_ledger_guest_claim(uuid, bytea, bytea, integer, integer) TO authenticated;

CREATE FUNCTION public.resolve_ledger_guest_claim(p_token text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
  v_route record;
BEGIN
  v_token := guest_credentials.lock_ledger_claim_token(p_token);
  IF v_token.guest_id IS NULL THEN RETURN jsonb_build_object('status', 'not_found'); END IF;
  SELECT r.* INTO v_route FROM guest_credentials.ledger_guest_route(v_token.guest_id) r;
  IF v_route.claimed_by IS NOT NULL THEN RETURN jsonb_build_object('status', 'already_claimed'); END IF;
  IF v_token.sealed_keyring IS NULL THEN RETURN jsonb_build_object('status', 'not_found'); END IF;
  RETURN jsonb_build_object(
    'status', 'ready', 'guestId', v_token.guest_id, 'versionNo', v_token.expense_version_no,
    'groupId', v_route.group_id, 'groupName', v_route.group_name, 'currentEpoch', v_token.keyring_epoch,
    'sealedKeyring', v_token.sealed_keyring, 'sealedPreview', v_token.sealed_preview
  );
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_ledger_guest_claim(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_ledger_guest_claim(text) TO anon, authenticated;

CREATE FUNCTION public.revoke_ledger_guest_claim(p_guest_id uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group_id uuid;
BEGIN
  SELECT group_id INTO v_group_id FROM public.ledger_guests WHERE id = p_guest_id;
  PERFORM public.assert_member(v_group_id, v_actor);
  PERFORM public.lock_group(v_group_id);
  PERFORM public.assert_member(v_group_id, v_actor);
  PERFORM 1 FROM public.ledger_guests WHERE id = p_guest_id AND group_id = v_group_id FOR UPDATE;
  UPDATE guest_credentials.ledger_claim_tokens
  SET revoked_at = clock_timestamp(), sealed_keyring = NULL, sealed_preview = NULL
  WHERE guest_id = p_guest_id AND revoked_at IS NULL;
  RETURN jsonb_build_object('guestId', p_guest_id);
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_ledger_guest_claim(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_ledger_guest_claim(uuid) TO authenticated;

CREATE FUNCTION public.claim_ledger_guest_participant(p_guest_id uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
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
  SELECT r.* INTO v_route FROM guest_credentials.ledger_guest_route(p_guest_id) r;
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
  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions WHERE group_id = v_group_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.account_keys WHERE user_id = v_actor AND superseded_at IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;
  PERFORM public.assert_user_contact_allowed(v_actor, v_route.expense_creator_id);
  PERFORM public.assert_user_contact_allowed(v_actor, v_route.group_creator_id);

  INSERT INTO public.group_members AS gm (group_id, user_id, status, accepted_at)
  VALUES (v_group_id, v_actor, 'accepted', now())
  ON CONFLICT (group_id, user_id) DO UPDATE SET status = 'accepted', accepted_at = COALESCE(gm.accepted_at, now())
    WHERE gm.status <> 'accepted';
  UPDATE public.groups SET financial_history_shared_at = now()
  WHERE id = v_group_id AND financial_history_shared_at IS NULL;

  v_seq := public.next_ledger_seq(v_group_id);
  UPDATE public.ledger_guests SET claimed_by = v_actor, claimed_at = clock_timestamp(), claimed_seq = v_seq
  WHERE id = p_guest_id;
  UPDATE guest_credentials.ledger_claim_tokens SET sealed_keyring = NULL, sealed_preview = NULL
  WHERE guest_id = p_guest_id;

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_expense_id, ledger_seq, subject_user_id, payload)
  VALUES (v_group_id, v_actor, 'guest_claimed', v_route.expense_id, v_seq, v_actor, jsonb_build_object('guestId', p_guest_id))
  RETURNING id INTO v_event_id;
  PERFORM public.broadcast_group(v_group_id, v_seq, v_event_id);
  RETURN jsonb_build_object('groupId', v_group_id, 'expenseId', v_route.expense_id, 'ledgerVersion', v_seq, 'eventId', v_event_id);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_ledger_guest_participant(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.redeem_ledger_guest_claim(p_token text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
BEGIN
  PERFORM public.current_user_id();
  v_token := guest_credentials.lock_ledger_claim_token(p_token);
  IF v_token.guest_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  IF v_token.sealed_keyring IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.ledger_guests WHERE id = v_token.guest_id AND claimed_by IS NOT NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  RETURN public.claim_ledger_guest_participant(v_token.guest_id);
END;
$$;
REVOKE ALL ON FUNCTION public.redeem_ledger_guest_claim(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_ledger_guest_claim(text) TO authenticated;

CREATE FUNCTION guest_credentials.retire_ledger_guest_tokens_on_epoch_change() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE guest_credentials.ledger_claim_tokens t
  SET revoked_at = clock_timestamp(), sealed_keyring = NULL, sealed_preview = NULL
  FROM public.ledger_guests g
  WHERE t.guest_id = g.id AND g.group_id = NEW.id AND t.revoked_at IS NULL;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION guest_credentials.retire_ledger_guest_tokens_on_epoch_change() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER retire_ledger_guest_tokens_on_epoch_change
AFTER UPDATE OF current_epoch, rotation_required_at ON public.groups
FOR EACH ROW WHEN (
  OLD.current_epoch IS DISTINCT FROM NEW.current_epoch OR
  (OLD.rotation_required_at IS NULL AND NEW.rotation_required_at IS NOT NULL)
)
EXECUTE FUNCTION guest_credentials.retire_ledger_guest_tokens_on_epoch_change();

CREATE OR REPLACE FUNCTION public.get_ledger_expense_context(p_expense_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_group_id uuid;
  v_claim_links jsonb;
BEGIN
  SELECT e.group_id INTO v_group_id FROM public.ledger_expenses e WHERE e.id = p_expense_id;
  PERFORM public.assert_member(v_group_id, v_viewer);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('guestId', g.id, 'generation', t.generation) ORDER BY g.id), '[]'::jsonb)
  INTO v_claim_links
  FROM public.ledger_expenses e
  JOIN public.ledger_expense_versions v ON v.expense_id = e.id AND v.version_no = e.current_version_no
    AND v.group_id = e.group_id AND v.lifecycle = 'active'
  JOIN public.ledger_guests g ON g.id = ANY (v.guest_ids) AND g.created_in_expense_id = e.id
    AND g.group_id = e.group_id AND g.claimed_by IS NULL
  JOIN public.groups grp ON grp.id = e.group_id AND grp.rotation_required_at IS NULL
  JOIN guest_credentials.ledger_claim_tokens t ON t.guest_id = g.id AND t.expense_version_no = v.version_no
    AND t.keyring_epoch = grp.current_epoch AND t.revoked_at IS NULL AND t.sealed_keyring IS NOT NULL
    AND t.expires_at > statement_timestamp()
  JOIN public.group_members gm ON gm.group_id = grp.id AND gm.user_id = t.created_by AND gm.status = 'accepted'
  WHERE e.id = p_expense_id AND e.status = 'active';
  RETURN jsonb_build_object('groupId', v_group_id, 'assignmentRoom', NULL, 'claimLinks', v_claim_links);
END;
$$;
REVOKE ALL ON FUNCTION public.get_ledger_expense_context(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ledger_expense_context(uuid) TO authenticated;
