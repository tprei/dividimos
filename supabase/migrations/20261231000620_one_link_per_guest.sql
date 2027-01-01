SET lock_timeout = '5s';

-- A guest is on any number of the group's bills, so their link is for all of them. It lasts until it expires, is turned
-- off, or the group's key changes, and lives 30 days counted from the last time its invite was opened on the phone that
-- made it. Those links have preview schema 3.
-- Links from before have preview schema 2 and keep the rules they were made under: 7 days, and only while the bill the
-- guest was added with stays at the version the link was made from. Apps that were not updated still make and read them,
-- so what schema 2 asks and answers does not change here.

ALTER TABLE guest_credentials.ledger_claim_tokens DROP CONSTRAINT ledger_claim_tokens_preview_schema_check;
ALTER TABLE guest_credentials.ledger_claim_tokens
  ADD CONSTRAINT ledger_claim_tokens_preview_schema_check CHECK (preview_schema IN (2, 3)) NOT VALID;
ALTER TABLE guest_credentials.ledger_claim_tokens VALIDATE CONSTRAINT ledger_claim_tokens_preview_schema_check;

-- The recorded version of the bill the guest was added with. Null once it is deleted or does not list them.
CREATE FUNCTION guest_credentials.ledger_guest_first_bill_version(p_guest_id uuid) RETURNS integer
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT b.version_no
  FROM public.ledger_guests g
  CROSS JOIN LATERAL guest_credentials.ledger_guest_bills(g.id) b
  WHERE g.id = p_guest_id AND b.expense_id = g.created_in_expense_id
$$;

ALTER FUNCTION guest_credentials.ledger_guest_first_bill_version(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION guest_credentials.ledger_guest_first_bill_version(uuid) FROM PUBLIC;

CREATE FUNCTION guest_credentials.ledger_claim_token_fits_bill(p_guest_id uuid, p_preview_schema smallint, p_expense_version_no integer) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT p_preview_schema = 3
    OR p_expense_version_no IS NOT DISTINCT FROM guest_credentials.ledger_guest_first_bill_version(p_guest_id)
$$;

ALTER FUNCTION guest_credentials.ledger_claim_token_fits_bill(uuid, smallint, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION guest_credentials.ledger_claim_token_fits_bill(uuid, smallint, integer) FROM PUBLIC;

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
      WHERE r.keyring_epoch = v_token.keyring_epoch
        AND guest_credentials.ledger_claim_token_fits_bill(v_guest_id, v_token.preview_schema, v_token.expense_version_no)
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
      WHERE r.keyring_epoch = v_token.keyring_epoch
        AND guest_credentials.ledger_claim_token_fits_bill(v_guest_id, v_token.preview_schema, v_token.expense_version_no)
    )
  ) THEN
    RETURN NULL;
  END IF;
  RETURN v_token;
END;
$$;

ALTER FUNCTION guest_credentials.lock_ledger_claim_token(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION guest_credentials.lock_ledger_claim_token(text) FROM PUBLIC;

-- Only apps that were not updated let the server make the token, so this one only makes schema 2 links.
CREATE OR REPLACE FUNCTION public.issue_ledger_guest_claim(p_guest_id uuid, p_sealed_keyring bytea, p_sealed_preview bytea, p_expected_version_no integer, p_current_epoch integer, p_preview_schema smallint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group_id uuid;
  v_route record;
  v_version_no integer;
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
  v_version_no := guest_credentials.ledger_guest_first_bill_version(p_guest_id);
  IF v_version_no IS NULL THEN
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
  IF v_version_no IS DISTINCT FROM p_expected_version_no THEN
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

ALTER FUNCTION public.issue_ledger_guest_claim(uuid, bytea, bytea, integer, integer, smallint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.issue_ledger_guest_claim(uuid, bytea, bytea, integer, integer, smallint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_ledger_guest_claim(uuid, bytea, bytea, integer, integer, smallint) TO authenticated;

-- A link whose token the app makes: schema 3 from this app, schema 2 from one that was not updated.
CREATE OR REPLACE FUNCTION public.issue_ledger_guest_claim(p_guest_id uuid, p_sealed_keyring bytea, p_sealed_preview bytea, p_expected_version_no integer, p_current_epoch integer, p_preview_schema smallint, p_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group_id uuid;
  v_route record;
  v_version_no integer;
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
  v_version_no := CASE p_preview_schema
    WHEN 2 THEN guest_credentials.ledger_guest_first_bill_version(p_guest_id)
    ELSE v_route.expense_version_no
  END;
  IF v_version_no IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_not_found';
  END IF;
  IF v_route.claimed_by IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_already_claimed';
  END IF;
  PERFORM public.assert_dm_open(v_group_id);
  IF p_token IS NULL OR p_token !~ '^gst2_[A-Za-z0-9_-]{43}$'
     OR p_preview_schema IS NULL OR p_preview_schema NOT IN (2, 3)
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
  IF v_version_no IS DISTINCT FROM p_expected_version_no THEN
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

  v_expires_at := v_now + CASE p_preview_schema WHEN 2 THEN interval '7 days' ELSE interval '30 days' END;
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

-- The numbers a guest reads before entering are sealed into the link, so they get old as bills are added. Whoever holds
-- the link renews them when they open its invite again, and the same link starts its 30 days over. A link from before
-- that still works becomes one for every bill.
CREATE FUNCTION public.renew_ledger_guest_claim(p_guest_id uuid, p_token text, p_sealed_preview bytea) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group_id uuid;
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
  v_expires_at timestamptz;
BEGIN
  SELECT group_id INTO v_group_id FROM public.ledger_guests WHERE id = p_guest_id;
  PERFORM public.assert_member(v_group_id, v_actor);
  IF p_sealed_preview IS NULL OR octet_length(p_sealed_preview) NOT BETWEEN 1 AND 4096 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  -- Takes the group, guest and credential locks, and returns nothing for a link that no longer works.
  v_token := guest_credentials.lock_ledger_claim_token(p_token);
  PERFORM public.assert_member(v_group_id, v_actor);
  IF v_token.guest_id IS DISTINCT FROM p_guest_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_guests WHERE id = p_guest_id AND claimed_by IS NOT NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_already_claimed';
  END IF;

  v_expires_at := clock_timestamp() + interval '30 days';
  UPDATE guest_credentials.ledger_claim_tokens
  SET sealed_preview = p_sealed_preview, preview_schema = 3, expires_at = v_expires_at
  WHERE guest_id = p_guest_id;
  RETURN jsonb_build_object('token', p_token, 'expiresAt', v_expires_at);
END;
$$;

ALTER FUNCTION public.renew_ledger_guest_claim(uuid, text, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.renew_ledger_guest_claim(uuid, text, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.renew_ledger_guest_claim(uuid, text, bytea) TO authenticated;

-- Where in the ledger a bill or payment of the guest's changed last.
CREATE FUNCTION guest_credentials.ledger_guest_changed_at_seq(p_guest_id uuid) RETURNS bigint
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT GREATEST(
    -- Any version of a bill that listed the guest once, because taking them off it changes what they owe too.
    (SELECT max(changed.seq) FROM public.ledger_expense_versions changed
     WHERE changed.group_id = g.group_id AND EXISTS (
       SELECT 1 FROM public.ledger_expense_versions v
       WHERE v.expense_id = changed.expense_id AND g.id = ANY (v.guest_ids)
     )),
    (SELECT max(GREATEST(s.seq, s.void_seq)) FROM public.ledger_settlements s
     WHERE s.group_id = g.group_id AND s.from_kind = 'guest' AND s.from_id = g.id)
  )
  FROM public.ledger_guests g
  WHERE g.id = p_guest_id
$$;

ALTER FUNCTION guest_credentials.ledger_guest_changed_at_seq(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION guest_credentials.ledger_guest_changed_at_seq(uuid) FROM PUBLIC;

-- Whoever opens a link reads how many bills it is for now. The sealed numbers cannot be read here, so the answer also
-- says where the guest's bills and payments changed last, and the page leaves out numbers older than that.
-- An app that was not updated asks for version 2. It refuses an answer with more in it and cannot read a schema 3 link,
-- so it gets the answer it knows, or an error that goes away once the page loads again.
CREATE OR REPLACE FUNCTION public.resolve_ledger_guest_claim(p_token text, p_preview_version smallint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
  v_group_id uuid;
  v_claimed_by uuid;
  v_answer jsonb;
BEGIN
  IF p_preview_version IS NULL OR p_preview_version NOT IN (2, 3) THEN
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
  IF v_token.sealed_keyring IS NULL THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  IF v_token.preview_schema > p_preview_version THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unsupported_schema';
  END IF;
  v_answer := jsonb_build_object(
    'status', 'ready', 'guestId', v_token.guest_id, 'versionNo', v_token.expense_version_no,
    'groupId', v_group_id, 'currentEpoch', v_token.keyring_epoch,
    'sealedKeyring', v_token.sealed_keyring, 'sealedPreview', v_token.sealed_preview
  );
  IF p_preview_version = 2 THEN RETURN v_answer; END IF;
  RETURN v_answer || jsonb_build_object(
    'billCount', (SELECT count(*) FROM guest_credentials.ledger_guest_bills(v_token.guest_id)),
    'changedAtSeq', guest_credentials.ledger_guest_changed_at_seq(v_token.guest_id)
  );
END;
$$;

ALTER FUNCTION public.resolve_ledger_guest_claim(text, smallint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.resolve_ledger_guest_claim(text, smallint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_ledger_guest_claim(text, smallint) TO anon;
GRANT EXECUTE ON FUNCTION public.resolve_ledger_guest_claim(text, smallint) TO authenticated;

-- A claim takes every bill of the guest, so it only goes through for the bills the person was shown. Doing it again
-- after it worked answers the same, whatever changed since.
CREATE FUNCTION public.redeem_ledger_guest_claim(p_token text, p_shown_at_seq bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
BEGIN
  PERFORM public.current_user_id();
  IF p_shown_at_seq IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_token := guest_credentials.lock_ledger_claim_token(p_token);
  IF EXISTS (SELECT 1 FROM public.ledger_guests g WHERE g.id = v_token.guest_id AND g.claimed_by IS NULL)
     AND guest_credentials.ledger_guest_changed_at_seq(v_token.guest_id) IS DISTINCT FROM p_shown_at_seq THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;
  RETURN public.redeem_ledger_guest_claim(p_token);
END;
$$;

ALTER FUNCTION public.redeem_ledger_guest_claim(text, bigint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_ledger_guest_claim(text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_ledger_guest_claim(text, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.redeem_ledger_guest_claim(text, bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_ledger_expense_context(p_expense_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_group_id uuid;
  v_claim_links jsonb;
  v_assignment_room jsonb;
BEGIN
  SELECT e.group_id INTO v_group_id FROM public.ledger_expenses e WHERE e.id = p_expense_id;
  PERFORM public.assert_member(v_group_id, v_viewer);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('guestId', g.id, 'generation', t.generation) ORDER BY g.id), '[]'::jsonb)
  INTO v_claim_links
  FROM public.ledger_expenses e
  JOIN public.ledger_expense_versions v ON v.expense_id = e.id AND v.version_no = e.current_version_no
    AND v.group_id = e.group_id AND v.lifecycle = 'active'
  JOIN public.ledger_guests g ON g.id = ANY (v.guest_ids) AND g.group_id = e.group_id AND g.claimed_by IS NULL
  JOIN public.groups grp ON grp.id = e.group_id AND grp.rotation_required_at IS NULL
  JOIN guest_credentials.ledger_claim_tokens t ON t.guest_id = g.id
    AND t.keyring_epoch = grp.current_epoch AND t.revoked_at IS NULL AND t.sealed_keyring IS NOT NULL
    AND t.expires_at > statement_timestamp()
    AND guest_credentials.ledger_claim_token_fits_bill(g.id, t.preview_schema, t.expense_version_no)
  JOIN public.group_members gm ON gm.group_id = grp.id AND gm.user_id = t.created_by AND gm.status = 'accepted'
  WHERE e.id = p_expense_id AND e.status = 'active';
  SELECT jsonb_build_object('id', r.id, 'hostUserId', r.host_user_id)
  INTO v_assignment_room
  FROM public.assignment_rooms r
  WHERE r.ledger_expense_id = p_expense_id;
  RETURN jsonb_build_object(
    'groupId', v_group_id, 'assignmentRoom', v_assignment_room, 'claimLinks', v_claim_links
  );
END;
$$;

ALTER FUNCTION public.get_ledger_expense_context(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_ledger_expense_context(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_ledger_expense_context(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_ledger_expense_context(uuid) TO authenticated;
