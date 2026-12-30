-- A short guest link is /claim#<secret>. The app makes both the claim's token and the key that opens it out of
-- the secret, which never reaches the server. Only the token's digest is stored, as before.
-- Installed apps keep calling the signature without p_token, which makes its own token, with the prefix gst1_. The
-- app's has gst2_, so a link the server made, live or long gone, never opens one the app made.

-- Every read and claim of a link goes through here, and both prefixes work.
CREATE OR REPLACE FUNCTION guest_credentials.lock_ledger_claim_token(p_token text) RETURNS guest_credentials.ledger_claim_tokens
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_digest bytea;
  v_guest_id uuid;
  v_group_id uuid;
  v_claimed_by uuid;
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
BEGIN
  -- Writes nothing: a stale token is refused without taking the group lock.
  IF p_token IS NULL OR length(p_token) <> 48 OR p_token !~ '^gst[12]_[A-Za-z0-9_-]{43}$' THEN
    RETURN NULL;
  END IF;
  v_digest := extensions.digest(convert_to(p_token, 'utf8'), 'sha256');
  SELECT t.* INTO v_token FROM guest_credentials.ledger_claim_tokens t WHERE t.token_digest = v_digest;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_guest_id := v_token.guest_id;
  SELECT g.group_id, g.claimed_by INTO v_group_id, v_claimed_by
  FROM public.ledger_guests g WHERE g.id = v_guest_id;

  IF v_claimed_by IS NULL AND NOT (
    v_token.revoked_at IS NULL AND v_token.expires_at > clock_timestamp() AND EXISTS (
      SELECT 1 FROM guest_credentials.ledger_guest_routing(v_guest_id) r
      JOIN public.groups grp ON grp.id = r.group_id AND grp.rotation_required_at IS NULL
      JOIN public.group_members gm ON gm.group_id = grp.id AND gm.user_id = v_token.created_by AND gm.status = 'accepted'
      WHERE r.expense_version_no = v_token.expense_version_no AND r.keyring_epoch = v_token.keyring_epoch
    )
  ) THEN
    RETURN NULL;
  END IF;
  IF v_claimed_by IS NOT NULL THEN RETURN v_token; END IF;

  PERFORM 1 FROM public.groups WHERE id = v_group_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT g.claimed_by INTO v_claimed_by FROM public.ledger_guests g
  WHERE g.id = v_guest_id AND g.group_id = v_group_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT t.* INTO v_token FROM guest_credentials.ledger_claim_tokens t
  WHERE t.guest_id = v_guest_id AND t.token_digest = v_digest FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_claimed_by IS NULL AND NOT (
    v_token.revoked_at IS NULL AND v_token.expires_at > clock_timestamp() AND EXISTS (
      SELECT 1 FROM guest_credentials.ledger_guest_routing(v_guest_id) r
      JOIN public.groups grp ON grp.id = r.group_id AND grp.rotation_required_at IS NULL
      JOIN public.group_members gm ON gm.group_id = grp.id AND gm.user_id = v_token.created_by AND gm.status = 'accepted'
      WHERE r.expense_version_no = v_token.expense_version_no AND r.keyring_epoch = v_token.keyring_epoch
    )
  ) THEN
    RETURN NULL;
  END IF;
  RETURN v_token;
END;
$$;

ALTER FUNCTION guest_credentials.lock_ledger_claim_token(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION guest_credentials.lock_ledger_claim_token(text) FROM PUBLIC;

CREATE FUNCTION public.issue_ledger_guest_claim(p_guest_id uuid, p_sealed_keyring bytea, p_sealed_preview bytea, p_expected_version_no integer, p_current_epoch integer, p_preview_schema smallint, p_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group_id uuid;
  v_route record;
  v_digest bytea;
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
  IF p_token IS NULL OR p_token !~ '^gst2_[A-Za-z0-9_-]{43}$'
     OR p_preview_schema IS DISTINCT FROM 2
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
  v_digest := extensions.digest(convert_to(p_token, 'utf8'), 'sha256');

  -- The same request again, after its answer was lost: the link it made is still the live one.
  SELECT expires_at INTO v_expires_at FROM guest_credentials.ledger_claim_tokens
  WHERE guest_id = p_guest_id AND token_digest = v_digest AND created_by = v_actor
    AND revoked_at IS NULL AND expires_at > v_now
    AND expense_version_no = p_expected_version_no AND keyring_epoch = p_current_epoch
    AND sealed_keyring = p_sealed_keyring AND sealed_preview = p_sealed_preview;
  IF FOUND THEN
    RETURN jsonb_build_object('token', p_token, 'expiresAt', v_expires_at);
  END IF;

  -- The primary key decides between two calls with one token: the second waits for the first, then inserts nothing.
  INSERT INTO guest_credentials.used_link_tokens (token_digest) VALUES (v_digest) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_expires_at := v_now + interval '7 days';
  INSERT INTO guest_credentials.ledger_claim_tokens AS t (
    guest_id, token_digest, generation, expires_at, created_at, created_by,
    expense_version_no, keyring_epoch, sealed_keyring, sealed_preview, preview_schema
  ) VALUES (
    p_guest_id, v_digest, 1, v_expires_at, v_now, v_actor,
    p_expected_version_no, p_current_epoch, p_sealed_keyring, p_sealed_preview, p_preview_schema
  ) ON CONFLICT (guest_id) DO UPDATE SET
    token_digest = EXCLUDED.token_digest, generation = t.generation + 1, expires_at = EXCLUDED.expires_at,
    created_at = EXCLUDED.created_at, created_by = EXCLUDED.created_by,
    expense_version_no = EXCLUDED.expense_version_no, keyring_epoch = EXCLUDED.keyring_epoch,
    sealed_keyring = EXCLUDED.sealed_keyring, sealed_preview = EXCLUDED.sealed_preview,
    preview_schema = EXCLUDED.preview_schema, revoked_at = NULL;
  RETURN jsonb_build_object('token', p_token, 'expiresAt', v_expires_at);
END;
$$;

ALTER FUNCTION public.issue_ledger_guest_claim(uuid, bytea, bytea, integer, integer, smallint, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.issue_ledger_guest_claim(uuid, bytea, bytea, integer, integer, smallint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_ledger_guest_claim(uuid, bytea, bytea, integer, integer, smallint, text) TO authenticated;
