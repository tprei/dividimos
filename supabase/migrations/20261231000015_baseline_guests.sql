-- Initial schema of the end-to-end encrypted ledger: guests and their claim tokens.

BEGIN;

SET LOCAL check_function_bodies = false;

SELECT pg_catalog.set_config('search_path', '', true);

--
-- Name: ledger_claim_tokens; Type: TABLE; Schema: guest_credentials; Owner: postgres
--

CREATE TABLE "guest_credentials"."ledger_claim_tokens" (
    "guest_id" "uuid" NOT NULL,
    "token_digest" "bytea" NOT NULL,
    "generation" integer NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "created_at" timestamp with time zone NOT NULL,
    "created_by" "uuid" NOT NULL,
    "expense_version_no" integer NOT NULL,
    "keyring_epoch" integer NOT NULL,
    "sealed_keyring" "bytea",
    "sealed_preview" "bytea",
    "revoked_at" timestamp with time zone,
    "preview_schema" smallint NOT NULL,
    CONSTRAINT "ledger_claim_tokens_preview_schema_check" CHECK (("preview_schema" = 2)),
    CONSTRAINT "ledger_claim_tokens_shape" CHECK ((("octet_length"("token_digest") = 32) AND ("generation" > 0) AND ("expense_version_no" > 0) AND ("keyring_epoch" > 0) AND (("sealed_keyring" IS NULL) = ("sealed_preview" IS NULL)) AND (("sealed_keyring" IS NULL) OR (("octet_length"("sealed_keyring") >= 1) AND ("octet_length"("sealed_keyring") <= 65536))) AND (("sealed_preview" IS NULL) OR (("octet_length"("sealed_preview") >= 1) AND ("octet_length"("sealed_preview") <= 4096))) AND (("revoked_at" IS NULL) OR ("sealed_keyring" IS NULL))))
);


ALTER TABLE "guest_credentials"."ledger_claim_tokens" OWNER TO "postgres";

--
-- Name: ledger_claim_tokens ledger_claim_tokens_pkey; Type: CONSTRAINT; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE ONLY "guest_credentials"."ledger_claim_tokens"
    ADD CONSTRAINT "ledger_claim_tokens_pkey" PRIMARY KEY ("guest_id");


--
-- Name: ledger_claim_tokens ledger_claim_tokens_token_digest_key; Type: CONSTRAINT; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE ONLY "guest_credentials"."ledger_claim_tokens"
    ADD CONSTRAINT "ledger_claim_tokens_token_digest_key" UNIQUE ("token_digest");


--
-- Name: ledger_claim_tokens; Type: ROW SECURITY; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE "guest_credentials"."ledger_claim_tokens" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "ledger_claim_tokens"; Type: ACL; Schema: guest_credentials; Owner: postgres
--

GRANT ALL ON TABLE "guest_credentials"."ledger_claim_tokens" TO "service_role";


--
-- Name: ledger_guests; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."ledger_guests" (
    "id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "created_in_expense_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "claimed_by" "uuid",
    "claimed_at" timestamp with time zone,
    "claimed_seq" bigint,
    CONSTRAINT "ledger_guests_claim_seq_state" CHECK ((("claimed_by" IS NULL) = ("claimed_seq" IS NULL))),
    CONSTRAINT "ledger_guests_claim_state" CHECK (((("claimed_by" IS NULL) = ("claimed_at" IS NULL)) AND (("claimed_seq" IS NULL) OR ("claimed_by" IS NOT NULL))))
);


ALTER TABLE "public"."ledger_guests" OWNER TO "postgres";

--
-- Name: ledger_guests ledger_guests_group_id_claimed_seq_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_guests"
    ADD CONSTRAINT "ledger_guests_group_id_claimed_seq_key" UNIQUE ("group_id", "claimed_seq");


--
-- Name: ledger_guests ledger_guests_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_guests"
    ADD CONSTRAINT "ledger_guests_pkey" PRIMARY KEY ("id");


--
-- Name: ledger_guests_created_in_expense_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_guests_created_in_expense_idx" ON "public"."ledger_guests" USING "btree" ("created_in_expense_id");


--
-- Name: ledger_guests_group_claimed_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_guests_group_claimed_idx" ON "public"."ledger_guests" USING "btree" ("group_id", "claimed_seq") WHERE ("claimed_by" IS NOT NULL);


--
-- Name: ledger_guests; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."ledger_guests" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "ledger_guests"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."ledger_guests" TO "service_role";


--
-- Name: ledger_claim_tokens ledger_claim_tokens_creator_fk; Type: FK CONSTRAINT; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE ONLY "guest_credentials"."ledger_claim_tokens"
    ADD CONSTRAINT "ledger_claim_tokens_creator_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id");


--
-- Name: ledger_claim_tokens ledger_claim_tokens_guest_fk; Type: FK CONSTRAINT; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE ONLY "guest_credentials"."ledger_claim_tokens"
    ADD CONSTRAINT "ledger_claim_tokens_guest_fk" FOREIGN KEY ("guest_id") REFERENCES "public"."ledger_guests"("id") ON DELETE CASCADE;


--
-- Name: ledger_guests ledger_guests_claimed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_guests"
    ADD CONSTRAINT "ledger_guests_claimed_by_fkey" FOREIGN KEY ("claimed_by") REFERENCES "public"."users"("id");


--
-- Name: ledger_guests ledger_guests_created_in_expense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_guests"
    ADD CONSTRAINT "ledger_guests_created_in_expense_id_fkey" FOREIGN KEY ("created_in_expense_id") REFERENCES "public"."ledger_expenses"("id") ON DELETE CASCADE;


--
-- Name: ledger_guests ledger_guests_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_guests"
    ADD CONSTRAINT "ledger_guests_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: ledger_guest_routing("uuid"); Type: FUNCTION; Schema: guest_credentials; Owner: postgres
--

CREATE FUNCTION "guest_credentials"."ledger_guest_routing"("p_guest_id" "uuid") RETURNS TABLE("group_id" "uuid", "group_creator_id" "uuid", "expense_id" "uuid", "expense_creator_id" "uuid", "expense_version_no" integer, "claimed_by" "uuid", "keyring_epoch" integer, "participant_user_ids" "uuid"[])
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  SELECT grp.id, grp.creator_id, e.id, e.creator_id, v.version_no,
    g.claimed_by, grp.current_epoch, v.participant_user_ids
  FROM public.ledger_guests g
  JOIN public.groups grp ON grp.id = g.group_id
  JOIN public.ledger_expenses e ON e.id = g.created_in_expense_id AND e.group_id = grp.id
  JOIN public.ledger_expense_versions v ON v.expense_id = e.id AND v.version_no = e.current_version_no
    AND v.group_id = grp.id AND v.lifecycle = 'active'
  WHERE g.id = p_guest_id AND e.status = 'active' AND g.id = ANY (v.guest_ids)
$$;


ALTER FUNCTION "guest_credentials"."ledger_guest_routing"("p_guest_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "ledger_guest_routing"("p_guest_id" "uuid"); Type: ACL; Schema: guest_credentials; Owner: postgres
--

REVOKE ALL ON FUNCTION "guest_credentials"."ledger_guest_routing"("p_guest_id" "uuid") FROM PUBLIC;


--
-- Name: lock_ledger_claim_token("text"); Type: FUNCTION; Schema: guest_credentials; Owner: postgres
--

CREATE FUNCTION "guest_credentials"."lock_ledger_claim_token"("p_token" "text") RETURNS "guest_credentials"."ledger_claim_tokens"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $_$
DECLARE
 v_digest bytea;
 v_guest_id uuid;
 v_group_id uuid;
 v_claimed_by uuid;
 v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
BEGIN
 -- Writes nothing: a stale token is refused without taking the group lock.
 IF p_token IS NULL OR length(p_token) <> 48 OR p_token !~ '^gst1_[A-Za-z0-9_-]{43}$' THEN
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
$_$;


ALTER FUNCTION "guest_credentials"."lock_ledger_claim_token"("p_token" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "lock_ledger_claim_token"("p_token" "text"); Type: ACL; Schema: guest_credentials; Owner: postgres
--

REVOKE ALL ON FUNCTION "guest_credentials"."lock_ledger_claim_token"("p_token" "text") FROM PUBLIC;


--
-- Name: claim_ledger_guest_participant("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."claim_ledger_guest_participant"("p_guest_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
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


ALTER FUNCTION "public"."claim_ledger_guest_participant"("p_guest_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "claim_ledger_guest_participant"("p_guest_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."claim_ledger_guest_participant"("p_guest_id" "uuid") FROM PUBLIC;


--
-- Name: issue_ledger_guest_claim("uuid", "bytea", "bytea", integer, integer, smallint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."issue_ledger_guest_claim"("p_guest_id" "uuid", "p_sealed_keyring" "bytea", "p_sealed_preview" "bytea", "p_expected_version_no" integer, "p_current_epoch" integer, "p_preview_schema" smallint) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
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


ALTER FUNCTION "public"."issue_ledger_guest_claim"("p_guest_id" "uuid", "p_sealed_keyring" "bytea", "p_sealed_preview" "bytea", "p_expected_version_no" integer, "p_current_epoch" integer, "p_preview_schema" smallint) OWNER TO "postgres";

--
-- Name: FUNCTION "issue_ledger_guest_claim"("p_guest_id" "uuid", "p_sealed_keyring" "bytea", "p_sealed_preview" "bytea", "p_expected_version_no" integer, "p_current_epoch" integer, "p_preview_schema" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."issue_ledger_guest_claim"("p_guest_id" "uuid", "p_sealed_keyring" "bytea", "p_sealed_preview" "bytea", "p_expected_version_no" integer, "p_current_epoch" integer, "p_preview_schema" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."issue_ledger_guest_claim"("p_guest_id" "uuid", "p_sealed_keyring" "bytea", "p_sealed_preview" "bytea", "p_expected_version_no" integer, "p_current_epoch" integer, "p_preview_schema" smallint) TO "authenticated";


--
-- Name: redeem_ledger_guest_claim("text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."redeem_ledger_guest_claim"("p_token" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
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


ALTER FUNCTION "public"."redeem_ledger_guest_claim"("p_token" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "redeem_ledger_guest_claim"("p_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."redeem_ledger_guest_claim"("p_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."redeem_ledger_guest_claim"("p_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."redeem_ledger_guest_claim"("p_token" "text") TO "authenticated";


--
-- Name: resolve_ledger_guest_claim("text", smallint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."resolve_ledger_guest_claim"("p_token" "text", "p_preview_version" smallint) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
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


ALTER FUNCTION "public"."resolve_ledger_guest_claim"("p_token" "text", "p_preview_version" smallint) OWNER TO "postgres";

--
-- Name: FUNCTION "resolve_ledger_guest_claim"("p_token" "text", "p_preview_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."resolve_ledger_guest_claim"("p_token" "text", "p_preview_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."resolve_ledger_guest_claim"("p_token" "text", "p_preview_version" smallint) TO "anon";
GRANT ALL ON FUNCTION "public"."resolve_ledger_guest_claim"("p_token" "text", "p_preview_version" smallint) TO "authenticated";


--
-- Name: revoke_ledger_guest_claim("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."revoke_ledger_guest_claim"("p_guest_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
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


ALTER FUNCTION "public"."revoke_ledger_guest_claim"("p_guest_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "revoke_ledger_guest_claim"("p_guest_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."revoke_ledger_guest_claim"("p_guest_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."revoke_ledger_guest_claim"("p_guest_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."revoke_ledger_guest_claim"("p_guest_id" "uuid") TO "authenticated";

COMMIT;
