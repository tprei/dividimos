SET lock_timeout = '5s';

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

CREATE TRIGGER retire_ledger_guest_tokens_on_epoch_change
AFTER UPDATE OF current_epoch, rotation_required_at ON public.groups
FOR EACH ROW WHEN (
  OLD.current_epoch IS DISTINCT FROM NEW.current_epoch OR
  (OLD.rotation_required_at IS NULL AND NEW.rotation_required_at IS NOT NULL)
)
EXECUTE FUNCTION guest_credentials.retire_ledger_guest_tokens_on_epoch_change();

ALTER TABLE guest_credentials.ledger_claim_tokens
  VALIDATE CONSTRAINT ledger_claim_tokens_guest_fk,
  VALIDATE CONSTRAINT ledger_claim_tokens_creator_fk,
  VALIDATE CONSTRAINT ledger_claim_tokens_shape;

ALTER TABLE public.ledger_guests VALIDATE CONSTRAINT ledger_guests_claim_seq_state;

CREATE OR REPLACE FUNCTION public.redeem_ledger_guest_claim(p_token text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
  v_group_id uuid;
  v_claimed_by uuid;
  v_ack jsonb;
BEGIN
  v_token := guest_credentials.lock_ledger_claim_token(p_token);
  IF v_token.guest_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  SELECT g.group_id, g.claimed_by INTO v_group_id, v_claimed_by
  FROM public.ledger_guests g WHERE g.id = v_token.guest_id;
  IF v_claimed_by IS NULL THEN
    IF v_token.sealed_keyring IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;
    RETURN public.claim_ledger_guest_participant(v_token.guest_id);
  END IF;
  IF v_claimed_by IS DISTINCT FROM v_actor THEN
    IF v_token.revoked_at IS NOT NULL OR v_token.expires_at <= clock_timestamp() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'already_claimed';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = v_group_id AND gm.user_id = v_actor AND gm.status = 'accepted'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  SELECT jsonb_build_object(
    'groupId', g.group_id, 'expenseId', ev.ledger_expense_id, 'ledgerVersion', g.claimed_seq, 'eventId', ev.id
  ) INTO v_ack
  FROM public.ledger_guests g
  JOIN public.group_events ev ON ev.group_id = g.group_id AND ev.kind = 'guest_claimed' AND ev.ledger_seq = g.claimed_seq
  WHERE g.id = v_token.guest_id;
  IF v_ack IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  RETURN v_ack;
END;
$$;

CREATE FUNCTION public.issue_ledger_guest_claim(
  p_guest_id uuid,
  p_sealed_keyring bytea,
  p_sealed_preview bytea,
  p_expected_version_no integer,
  p_current_epoch integer,
  p_preview_schema smallint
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

  SELECT r.* INTO v_route FROM guest_credentials.ledger_guest_routing(p_guest_id) r;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_not_found';
  END IF;
  IF v_route.claimed_by IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_already_claimed';
  END IF;
  PERFORM public.assert_dm_open(v_group_id);
  IF p_preview_schema IS DISTINCT FROM 2
     OR p_sealed_keyring IS NULL OR octet_length(p_sealed_keyring) NOT BETWEEN 1 AND 65536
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
    expense_version_no, keyring_epoch, sealed_keyring, sealed_preview, preview_schema
  ) VALUES (
    p_guest_id, extensions.digest(convert_to(v_token, 'utf8'), 'sha256'), 1, v_expires_at, v_now, v_actor,
    p_expected_version_no, p_current_epoch, p_sealed_keyring, p_sealed_preview, p_preview_schema
  ) ON CONFLICT (guest_id) DO UPDATE SET
    token_digest = EXCLUDED.token_digest, generation = t.generation + 1, expires_at = EXCLUDED.expires_at,
    created_at = EXCLUDED.created_at, created_by = EXCLUDED.created_by,
    expense_version_no = EXCLUDED.expense_version_no, keyring_epoch = EXCLUDED.keyring_epoch,
    sealed_keyring = EXCLUDED.sealed_keyring, sealed_preview = EXCLUDED.sealed_preview,
    preview_schema = EXCLUDED.preview_schema, revoked_at = NULL;
  RETURN jsonb_build_object('token', v_token, 'expiresAt', v_expires_at);
END;
$$;

CREATE FUNCTION public.resolve_ledger_guest_claim(p_token text, p_preview_version smallint) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
  v_group_id uuid;
  v_claimed_by uuid;
BEGIN
  IF p_preview_version IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF v_actor IS NOT NULL THEN v_actor := public.current_user_id(); END IF;
  v_token := guest_credentials.lock_ledger_claim_token(p_token);
  IF v_token.guest_id IS NULL THEN RETURN jsonb_build_object('status', 'not_found'); END IF;
  SELECT g.group_id, g.claimed_by INTO v_group_id, v_claimed_by
  FROM public.ledger_guests g WHERE g.id = v_token.guest_id;
  IF v_claimed_by IS NOT NULL THEN
    IF v_token.revoked_at IS NOT NULL OR v_token.expires_at <= clock_timestamp() THEN
      RETURN jsonb_build_object('status', 'not_found');
    END IF;
    IF v_claimed_by IS DISTINCT FROM v_actor THEN
      RETURN jsonb_build_object('status', 'already_claimed');
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = v_group_id AND gm.user_id = v_actor AND gm.status = 'accepted'
    ) THEN
      RETURN jsonb_build_object('status', 'not_found');
    END IF;
  END IF;
  IF v_token.sealed_keyring IS NULL OR v_token.preview_schema IS DISTINCT FROM 2 THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  RETURN jsonb_build_object(
    'status', 'ready', 'guestId', v_token.guest_id, 'versionNo', v_token.expense_version_no,
    'groupId', v_group_id, 'currentEpoch', v_token.keyring_epoch,
    'sealedKeyring', v_token.sealed_keyring, 'sealedPreview', v_token.sealed_preview
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_ledger_guest_participant(p_guest_id uuid) RETURNS jsonb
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

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_expense_id, ledger_seq, subject_user_id, payload)
  VALUES (v_group_id, v_actor, 'guest_claimed', v_route.expense_id, v_seq, v_actor, jsonb_build_object('guestId', p_guest_id))
  RETURNING id INTO v_event_id;
  PERFORM public.broadcast_group(v_group_id, v_seq, v_event_id);
  RETURN jsonb_build_object('groupId', v_group_id, 'expenseId', v_route.expense_id, 'ledgerVersion', v_seq, 'eventId', v_event_id);
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_ledger_guest_claim(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.revoke_ledger_guest_claim(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.claim_ledger_guest_participant(uuid) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.redeem_ledger_guest_claim(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.redeem_ledger_guest_claim(text) TO authenticated;

REVOKE ALL ON FUNCTION guest_credentials.retire_ledger_guest_tokens_on_epoch_change() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.claim_ledger_guest_participant(uuid) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.claim_ledger_guest_participant(uuid) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.redeem_ledger_guest_claim(text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.redeem_ledger_guest_claim(text) TO authenticated;

REVOKE ALL ON FUNCTION public.issue_ledger_guest_claim(uuid, bytea, bytea, integer, integer, smallint)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.issue_ledger_guest_claim(uuid, bytea, bytea, integer, integer, smallint)
  TO authenticated;

REVOKE ALL ON FUNCTION public.resolve_ledger_guest_claim(text, smallint)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.resolve_ledger_guest_claim(text, smallint) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.claim_ledger_guest_participant(uuid) FROM PUBLIC, anon, authenticated, service_role;
