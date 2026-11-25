-- A claim token into a keyringed group stores the keyring sealed under a link
-- key that only travels in the URL fragment. The keyed overload requires the
-- sealed keyring, which the keyless one lacks, so a call resolves to exactly
-- one overload while the keyless one stays callable. Resolving a ready token
-- hands the blob, the group id and the current epoch to whoever holds it, and
-- claiming a guest into a keyringed group needs account keys, because a
-- member without keys can receive no wraps and blocks every later rotation.

CREATE FUNCTION public.create_guest_claim_token(p_guest_id uuid, p_sealed_keyring bytea)
RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_group_id uuid;
  v_guest RECORD;
  v_current_epoch integer;
  v_rotation_required_at timestamptz;
  v_bytes bytea;
  v_token text;
  v_digest bytea;
  v_expires_at timestamptz;
BEGIN
  v_actor := public.current_user_id();

  IF p_guest_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_not_found';
  END IF;

  SELECT e.group_id
  INTO v_group_id
  FROM public.guests g
  JOIN public.expenses e ON e.id = g.expense_id
  WHERE g.id = p_guest_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_not_found';
  END IF;

  PERFORM public.lock_group(v_group_id);

  SELECT g.id, g.claimed_by, e.group_id
  INTO v_guest
  FROM public.guests g
  JOIN public.expenses e ON e.id = g.expense_id
  WHERE g.id = p_guest_id
  FOR UPDATE OF g, e;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_not_found';
  END IF;

  PERFORM public.assert_member(v_guest.group_id, v_actor);

  IF v_guest.claimed_by IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_already_claimed';
  END IF;

  IF p_sealed_keyring IS NOT NULL
     AND (octet_length(p_sealed_keyring) < 1 OR octet_length(p_sealed_keyring) > 65536) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT current_epoch, rotation_required_at INTO v_current_epoch, v_rotation_required_at
  FROM public.groups WHERE id = v_guest.group_id;

  IF (v_current_epoch IS NULL) <> (p_sealed_keyring IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_rotation_required_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;

  v_expires_at := now() + interval '7 days';
  v_bytes := extensions.gen_random_bytes(32);
  v_token := 'gst1_' || rtrim(translate(encode(v_bytes, 'base64'), '+/', '-_'), '=');
  v_digest := extensions.digest(convert_to(v_token, 'utf8'), 'sha256');

  INSERT INTO guest_credentials.claim_tokens AS ct
    (guest_id, token_digest, generation, expires_at, created_at, created_by, sealed_keyring)
  VALUES (p_guest_id, v_digest, 1, v_expires_at, now(), v_actor, p_sealed_keyring)
  ON CONFLICT (guest_id)
  DO UPDATE SET token_digest = EXCLUDED.token_digest,
                generation = ct.generation + 1,
                expires_at = EXCLUDED.expires_at,
                created_at = now(),
                created_by = EXCLUDED.created_by,
                sealed_keyring = EXCLUDED.sealed_keyring;

  RETURN jsonb_build_object('token', v_token, 'expiresAt', to_jsonb(v_expires_at));
END;
$$;

REVOKE ALL ON FUNCTION public.create_guest_claim_token(uuid, bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_guest_claim_token(uuid, bytea) TO authenticated;

CREATE OR REPLACE FUNCTION public.resolve_guest_claim_token(p_token text)
RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_digest bytea;
  v_rec RECORD;
  v_not_found jsonb;
BEGIN
  v_not_found := jsonb_build_object(
    'guestId', NULL,
    'displayName', NULL,
    'expenseTitle', NULL,
    'groupName', NULL,
    'shareCents', NULL,
    'status', 'not_found',
    'groupId', NULL,
    'currentEpoch', NULL,
    'sealedKeyring', NULL
  );

  IF p_token IS NULL OR length(trim(p_token)) = 0 THEN
    RETURN v_not_found;
  END IF;

  v_digest := extensions.digest(convert_to(p_token, 'utf8'), 'sha256');

  SELECT
    g.id AS guest_id,
    g.display_name,
    g.claimed_by,
    ev.title AS expense_title,
    grp.id AS group_id,
    grp.name AS group_name,
    grp.current_epoch,
    ct.sealed_keyring,
    COALESCE(ep.share_cents, 0) AS share_cents
  INTO v_rec
  FROM guest_credentials.claim_tokens ct
  JOIN public.guests g ON g.id = ct.guest_id
  JOIN public.expenses e ON e.id = g.expense_id
  JOIN public.expense_versions ev ON ev.expense_id = e.id AND ev.version_no = e.current_version_no
  JOIN public.groups grp ON grp.id = e.group_id
  LEFT JOIN public.current_expense_participants ep ON ep.expense_id = e.id AND ep.guest_id = g.id
  WHERE ct.token_digest = v_digest AND ct.expires_at > now();

  IF NOT FOUND THEN
    RETURN v_not_found;
  END IF;

  IF v_rec.claimed_by IS NOT NULL THEN
    RETURN jsonb_build_object(
      'guestId', v_rec.guest_id,
      'displayName', v_rec.display_name,
      'expenseTitle', v_rec.expense_title,
      'groupName', v_rec.group_name,
      'shareCents', v_rec.share_cents,
      'status', 'already_claimed',
      'groupId', NULL,
      'currentEpoch', NULL,
      'sealedKeyring', NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'guestId', v_rec.guest_id,
    'displayName', v_rec.display_name,
    'expenseTitle', v_rec.expense_title,
    'groupName', v_rec.group_name,
    'shareCents', v_rec.share_cents,
    'status', 'ready',
    'groupId', v_rec.group_id,
    'currentEpoch', v_rec.current_epoch,
    'sealedKeyring', v_rec.sealed_keyring
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_guest_claim_token(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_guest_claim_token(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_guest_participant(p_guest_id uuid)
RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_group_id uuid;
  v_rec RECORD;
  v_ledger_version bigint;
  v_event_id bigint;
  v_creator uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_guest_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  -- Identify the guest's group unlocked so the group lock is always taken
  -- before the guest/expense row locks. Both callers already hold this lock;
  -- re-acquiring it in the same transaction is a no-op.
  SELECT e.group_id
  INTO v_group_id
  FROM public.guests g
  JOIN public.expenses e ON e.id = g.expense_id
  WHERE g.id = p_guest_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  PERFORM public.lock_group(v_group_id);

  SELECT g.id, g.expense_id, g.display_name, g.claimed_by, e.group_id, e.creator_id, e.status AS expense_status, e.current_version_no
  INTO v_rec
  FROM public.guests g
  JOIN public.expenses e ON e.id = g.expense_id
  WHERE g.id = p_guest_id
  FOR UPDATE OF g, e;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  IF v_rec.claimed_by IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'already_claimed';
  END IF;

  IF v_rec.expense_status = 'deleted' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'expense_deleted';
  END IF;

  -- A guest dropped by a later edit keeps its row but no participant slot;
  -- redeeming that orphaned token would hand group membership to a stranger.
  IF NOT EXISTS (
    SELECT 1 FROM public.current_expense_participants
    WHERE expense_id = v_rec.expense_id AND guest_id = v_rec.id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.current_expense_participants
    WHERE expense_id = v_rec.expense_id AND user_id = v_actor AND kind = 'user'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'already_participant';
  END IF;

  PERFORM public.assert_dm_pair_allowed(v_rec.group_id, v_actor);

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = v_rec.group_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.groups grp
    WHERE grp.id = v_rec.group_id AND grp.current_epoch IS NOT NULL
  ) AND NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, v_rec.creator_id);

  SELECT creator_id INTO v_creator FROM public.groups WHERE id = v_rec.group_id;
  PERFORM public.assert_user_contact_allowed(v_actor, v_creator);

  UPDATE public.guests
  SET claimed_by = v_actor,
      claimed_at = now(),
      claimed_version_no = v_rec.current_version_no
  WHERE id = v_rec.id;

  INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
  VALUES (v_rec.group_id, v_actor, 'accepted', now())
  ON CONFLICT (group_id, user_id)
  DO UPDATE SET status = 'accepted', accepted_at = COALESCE(public.group_members.accepted_at, now());

  -- Shared-history latch: the claim just granted membership for an existing
  -- expense to a new user, so the expense's facts are shared from now on.
  UPDATE public.groups
  SET financial_history_shared_at = now()
  WHERE id = v_rec.group_id AND financial_history_shared_at IS NULL;

  v_ledger_version := public.recompute_group_balances(v_rec.group_id);

  v_event_id := public.emit_event(
    p_group_id => v_rec.group_id,
    p_kind => 'guest_claimed',
    p_actor => v_actor,
    p_expense_id => v_rec.expense_id,
    p_settlement_id => NULL,
    p_subject_user_id => v_actor,
    p_payload => jsonb_build_object('displayName', v_rec.display_name)
  );

  PERFORM public.broadcast_group(v_rec.group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'expenseId', v_rec.expense_id,
    'groupId', v_rec.group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_guest_participant(uuid)
  FROM PUBLIC, anon, authenticated;
