-- Initial schema of the end-to-end encrypted ledger: accounts, account keys, devices and blocks.

BEGIN;

SET LOCAL check_function_bodies = false;

SELECT pg_catalog.set_config('search_path', '', true);

SET default_table_access_method = "heap";

--
-- Name: account_devices; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."account_devices" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "label" "text" NOT NULL,
    "session_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    CONSTRAINT "account_devices_label_check" CHECK ((("length"("btrim"("label")) >= 1) AND ("length"("btrim"("label")) <= 60)))
);


ALTER TABLE "public"."account_devices" OWNER TO "postgres";

--
-- Name: account_devices account_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."account_devices"
    ADD CONSTRAINT "account_devices_pkey" PRIMARY KEY ("id");


--
-- Name: account_devices_one_per_session; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "account_devices_one_per_session" ON "public"."account_devices" USING "btree" ("user_id", "session_id") WHERE ("session_id" IS NOT NULL);


--
-- Name: account_devices; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."account_devices" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "account_devices"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."account_devices" TO "service_role";


--
-- Name: account_key_backups; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."account_key_backups" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "generation" integer NOT NULL,
    "credential_id_digest" "bytea" NOT NULL,
    "sealed_bundle" "bytea" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "account_key_backups_credential_id_digest_check" CHECK (("octet_length"("credential_id_digest") = 32)),
    CONSTRAINT "account_key_backups_sealed_bundle_check" CHECK ((("octet_length"("sealed_bundle") >= 1) AND ("octet_length"("sealed_bundle") <= 1024)))
);


ALTER TABLE "public"."account_key_backups" OWNER TO "postgres";

--
-- Name: account_key_backups account_key_backups_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."account_key_backups"
    ADD CONSTRAINT "account_key_backups_pkey" PRIMARY KEY ("id");


--
-- Name: account_key_backups account_key_backups_user_id_credential_id_digest_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."account_key_backups"
    ADD CONSTRAINT "account_key_backups_user_id_credential_id_digest_key" UNIQUE ("user_id", "credential_id_digest");


--
-- Name: account_key_backups; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."account_key_backups" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "account_key_backups"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."account_key_backups" TO "service_role";


--
-- Name: account_keys; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."account_keys" (
    "user_id" "uuid" NOT NULL,
    "generation" integer NOT NULL,
    "identity_public_key" "bytea" NOT NULL,
    "encryption_public_key" "bytea" NOT NULL,
    "endorsement" "bytea",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "superseded_at" timestamp with time zone,
    CONSTRAINT "account_keys_encryption_public_key_check" CHECK (("octet_length"("encryption_public_key") = 32)),
    CONSTRAINT "account_keys_endorsement_check" CHECK ((("endorsement" IS NULL) OR ("octet_length"("endorsement") = 64))),
    CONSTRAINT "account_keys_generation_check" CHECK (("generation" >= 1)),
    CONSTRAINT "account_keys_identity_public_key_check" CHECK (("octet_length"("identity_public_key") = 32))
);


ALTER TABLE "public"."account_keys" OWNER TO "postgres";

--
-- Name: account_keys account_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."account_keys"
    ADD CONSTRAINT "account_keys_pkey" PRIMARY KEY ("user_id", "generation");


--
-- Name: account_keys_one_active; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "account_keys_one_active" ON "public"."account_keys" USING "btree" ("user_id") WHERE ("superseded_at" IS NULL);


--
-- Name: account_keys; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."account_keys" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "account_keys"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."account_keys" TO "service_role";


--
-- Name: device_approval_requests; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."device_approval_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "device_label" "text" NOT NULL,
    "commitment" "bytea" NOT NULL,
    "approver_nonce" "bytea",
    "ephemeral_public_key" "bytea",
    "requester_nonce" "bytea",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "sealed_bundle" "bytea",
    "approved_at" timestamp with time zone,
    "consumed_at" timestamp with time zone,
    "cancelled_at" timestamp with time zone,
    "declined_at" timestamp with time zone,
    CONSTRAINT "device_approval_requests_approver_nonce_check" CHECK ((("approver_nonce" IS NULL) OR ("octet_length"("approver_nonce") = 32))),
    CONSTRAINT "device_approval_requests_commitment_check" CHECK (("octet_length"("commitment") = 32)),
    CONSTRAINT "device_approval_requests_device_label_check" CHECK ((("length"("btrim"("device_label")) >= 1) AND ("length"("btrim"("device_label")) <= 60))),
    CONSTRAINT "device_approval_requests_ephemeral_public_key_check" CHECK ((("ephemeral_public_key" IS NULL) OR ("octet_length"("ephemeral_public_key") = 32))),
    CONSTRAINT "device_approval_requests_requester_nonce_check" CHECK ((("requester_nonce" IS NULL) OR ("octet_length"("requester_nonce") = 32))),
    CONSTRAINT "device_approval_requests_sealed_bundle_check" CHECK ((("sealed_bundle" IS NULL) OR (("octet_length"("sealed_bundle") >= 1) AND ("octet_length"("sealed_bundle") <= 1024))))
);


ALTER TABLE "public"."device_approval_requests" OWNER TO "postgres";

--
-- Name: device_approval_requests device_approval_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."device_approval_requests"
    ADD CONSTRAINT "device_approval_requests_pkey" PRIMARY KEY ("id");


--
-- Name: device_approval_requests; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."device_approval_requests" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "device_approval_requests"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."device_approval_requests" TO "service_role";


--
-- Name: user_blocks; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."user_blocks" (
    "blocker_id" "uuid" NOT NULL,
    "blocked_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "user_blocks_not_self" CHECK (("blocker_id" <> "blocked_id"))
);


ALTER TABLE "public"."user_blocks" OWNER TO "postgres";

--
-- Name: user_blocks user_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."user_blocks"
    ADD CONSTRAINT "user_blocks_pkey" PRIMARY KEY ("blocker_id", "blocked_id");


--
-- Name: user_blocks_blocked_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "user_blocks_blocked_id_idx" ON "public"."user_blocks" USING "btree" ("blocked_id", "blocker_id");


--
-- Name: user_blocks; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."user_blocks" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "user_blocks"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."user_blocks" TO "service_role";


--
-- Name: users; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."users" (
    "id" "uuid" NOT NULL,
    "handle" "text" NOT NULL,
    "name" "text" NOT NULL,
    "email" "text" NOT NULL,
    "avatar_url" "text",
    "onboarded" boolean DEFAULT false NOT NULL,
    "notification_preferences" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_bot" boolean DEFAULT false NOT NULL,
    "deleted_at" timestamp with time zone,
    "pix_ct" "bytea",
    CONSTRAINT "users_handle_check" CHECK (("handle" ~ '^[a-z0-9_]{3,30}$'::"text")),
    CONSTRAINT "users_name_check" CHECK ((("length"("name") >= 1) AND ("length"("name") <= 80))),
    CONSTRAINT "users_pix_ct_bounds" CHECK ((("pix_ct" IS NULL) OR (("octet_length"("pix_ct") >= 1) AND ("octet_length"("pix_ct") <= 1024))))
);


ALTER TABLE "public"."users" OWNER TO "postgres";

--
-- Name: users users_handle_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."users"
    ADD CONSTRAINT "users_handle_key" UNIQUE ("handle");


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."users"
    ADD CONSTRAINT "users_pkey" PRIMARY KEY ("id");


--
-- Name: users; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."users" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "users"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."users" TO "service_role";


--
-- Name: account_devices account_devices_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."account_devices"
    ADD CONSTRAINT "account_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: account_key_backups account_key_backups_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."account_key_backups"
    ADD CONSTRAINT "account_key_backups_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: account_key_backups account_key_backups_user_id_generation_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."account_key_backups"
    ADD CONSTRAINT "account_key_backups_user_id_generation_fkey" FOREIGN KEY ("user_id", "generation") REFERENCES "public"."account_keys"("user_id", "generation") ON DELETE CASCADE;


--
-- Name: account_keys account_keys_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."account_keys"
    ADD CONSTRAINT "account_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: device_approval_requests device_approval_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."device_approval_requests"
    ADD CONSTRAINT "device_approval_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: user_blocks user_blocks_blocked_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."user_blocks"
    ADD CONSTRAINT "user_blocks_blocked_id_fkey" FOREIGN KEY ("blocked_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: user_blocks user_blocks_blocker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."user_blocks"
    ADD CONSTRAINT "user_blocks_blocker_id_fkey" FOREIGN KEY ("blocker_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: users users_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."users"
    ADD CONSTRAINT "users_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


--
-- Name: assert_live_device_session("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."assert_live_device_session"("p_user_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_session_id uuid;
BEGIN
  v_session_id := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;

  IF v_session_id IS NOT NULL AND (
    NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = v_session_id)
    OR EXISTS (
      SELECT 1 FROM public.account_devices d
      WHERE d.user_id = p_user_id AND d.session_id = v_session_id
        AND d.revoked_at IS NOT NULL
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'session_revoked';
  END IF;
END;
$$;


ALTER FUNCTION "public"."assert_live_device_session"("p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "assert_live_device_session"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_live_device_session"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_live_device_session"("p_user_id" "uuid") TO "service_role";


--
-- Name: assert_user_contact_allowed("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."assert_user_contact_allowed"("p_actor" "uuid", "p_other" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM 1 FROM public.users WHERE id IN (p_actor, p_other) ORDER BY id FOR SHARE;
  IF EXISTS (
    SELECT 1 FROM public.user_blocks b
    WHERE (b.blocker_id = p_actor AND b.blocked_id = p_other)
       OR (b.blocker_id = p_other AND b.blocked_id = p_actor)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;
END;
$$;


ALTER FUNCTION "public"."assert_user_contact_allowed"("p_actor" "uuid", "p_other" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "assert_user_contact_allowed"("p_actor" "uuid", "p_other" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_user_contact_allowed"("p_actor" "uuid", "p_other" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_user_contact_allowed"("p_actor" "uuid", "p_other" "uuid") TO "service_role";


--
-- Name: block_user("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."block_user"("p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_candidate_groups uuid[];
  v_dropping_groups uuid[];
  v_group_id uuid;
BEGIN
  v_actor := public.current_user_id();
  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF NOT public.increment_rate_limit('user_blocks', v_actor::text, 30, 3600) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'block_rate_limited';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id AND onboarded) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  PERFORM 1 FROM public.users WHERE id = v_actor FOR NO KEY UPDATE;
  INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES (v_actor, p_user_id)
  ON CONFLICT (blocker_id, blocked_id) DO NOTHING;

  SELECT COALESCE(array_agg(DISTINCT gm.group_id ORDER BY gm.group_id), ARRAY[]::uuid[]) INTO v_candidate_groups
  FROM public.group_members gm
  WHERE gm.user_id = v_actor AND gm.invited_by = p_user_id AND gm.status = 'invited';
  FOREACH v_group_id IN ARRAY v_candidate_groups LOOP
    PERFORM public.lock_group(v_group_id);
  END LOOP;

  SELECT COALESCE(array_agg(gm.group_id ORDER BY gm.group_id), ARRAY[]::uuid[]) INTO v_dropping_groups
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id
  WHERE gm.group_id = ANY (v_candidate_groups)
    AND gm.user_id = v_actor
    AND gm.invited_by = p_user_id
    AND gm.status = 'invited'
    AND g.kind = 'group'
    AND NOT EXISTS (
      SELECT 1
      FROM public.ledger_expense_versions lev
      WHERE lev.group_id = gm.group_id AND v_actor = ANY (lev.participant_user_ids)
    );

  FOREACH v_group_id IN ARRAY v_dropping_groups LOOP
    CONTINUE WHEN NOT public.try_charge_group_departure(v_group_id, v_actor, 'keyring.decline');
    DELETE FROM public.group_members
    WHERE group_id = v_group_id AND user_id = v_actor;
    DELETE FROM public.keyring_wraps
    WHERE group_id = v_group_id AND recipient_id = v_actor;
    PERFORM public.flag_group_keyring_rotation(v_group_id);
  END LOOP;

  PERFORM realtime.send('{}'::jsonb, 'blocks_changed', 'user:' || v_actor::text, true);
  RETURN public.get_user_blocks();
END;
$$;


ALTER FUNCTION "public"."block_user"("p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "block_user"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."block_user"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."block_user"("p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."block_user"("p_user_id" "uuid") TO "authenticated";


--
-- Name: broadcast_user("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."broadcast_user"("p_user_id" "uuid", "p_group_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  PERFORM realtime.send(
    jsonb_build_object('group_id', p_group_id),
    'membership', 'user:' || p_user_id::text, true
  );
END;
$$;


ALTER FUNCTION "public"."broadcast_user"("p_user_id" "uuid", "p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "broadcast_user"("p_user_id" "uuid", "p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."broadcast_user"("p_user_id" "uuid", "p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."broadcast_user"("p_user_id" "uuid", "p_group_id" "uuid") TO "service_role";


--
-- Name: broadcast_user_event("uuid", "text", "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."broadcast_user_event"("p_user_id" "uuid", "p_event" "text", "p_payload" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM realtime.send(p_payload, p_event, 'user:' || p_user_id::text, true);
END;
$$;


ALTER FUNCTION "public"."broadcast_user_event"("p_user_id" "uuid", "p_event" "text", "p_payload" "jsonb") OWNER TO "postgres";

--
-- Name: FUNCTION "broadcast_user_event"("p_user_id" "uuid", "p_event" "text", "p_payload" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."broadcast_user_event"("p_user_id" "uuid", "p_event" "text", "p_payload" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."broadcast_user_event"("p_user_id" "uuid", "p_event" "text", "p_payload" "jsonb") TO "service_role";


--
-- Name: cancel_device_approval("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."cancel_device_approval"("p_request_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.device_approval_requests
  SET cancelled_at = now(), sealed_bundle = NULL
  WHERE id = p_request_id
    AND user_id = v_actor
    AND consumed_at IS NULL
    AND cancelled_at IS NULL
    AND declined_at IS NULL
    AND expires_at > now();

  IF FOUND THEN
    PERFORM public.broadcast_user_event(
      v_actor,
      'device_approval',
      jsonb_build_object('request_id', p_request_id)
    );
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.device_approval_requests r
    WHERE r.id = p_request_id AND r.user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
  END IF;

  UPDATE public.device_approval_requests
  SET sealed_bundle = NULL
  WHERE id = p_request_id AND user_id = v_actor AND sealed_bundle IS NOT NULL;
END;
$$;


ALTER FUNCTION "public"."cancel_device_approval"("p_request_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "cancel_device_approval"("p_request_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."cancel_device_approval"("p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_device_approval"("p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."cancel_device_approval"("p_request_id" "uuid") TO "authenticated";


--
-- Name: complete_onboarding("text", "text", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."complete_onboarding"("p_handle" "text", "p_name" "text", "p_pix_ct" "bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
DECLARE
  v_actor uuid;
  v_handle text;
  v_name text;
  v_completed boolean;
  v_constraint text;
BEGIN
  v_actor := public.current_user_id();

  v_handle := lower(btrim(p_handle));
  IF v_handle IS NULL OR v_handle !~ '^[a-z0-9_]{3,30}$' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_handle';
  END IF;

  v_name := btrim(p_name);
  IF v_name IS NULL OR length(v_name) < 1 OR length(v_name) > 80 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_name';
  END IF;

  IF p_pix_ct IS NOT NULL AND octet_length(p_pix_ct) NOT BETWEEN 1 AND 1024 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF public.is_reserved_handle(v_handle)
     AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_actor AND handle = v_handle) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'handle_taken';
  END IF;

  BEGIN
    UPDATE public.users
    SET name = v_name,
        handle = v_handle,
        -- Skipping the Pix step must never clear a key an earlier save kept.
        pix_ct = COALESCE(p_pix_ct, public.users.pix_ct),
        onboarded = true,
        updated_at = now()
    WHERE id = v_actor AND onboarded = false;
    v_completed := FOUND;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_constraint = 'users_handle_key' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'handle_taken';
      END IF;
      RAISE;
  END;

  IF v_completed THEN
    RETURN jsonb_build_object('kind', 'completed');
  END IF;

  IF EXISTS (SELECT 1 FROM public.users WHERE id = v_actor AND onboarded = true) THEN
    RETURN jsonb_build_object('kind', 'already_completed');
  END IF;

  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
END;
$_$;


ALTER FUNCTION "public"."complete_onboarding"("p_handle" "text", "p_name" "text", "p_pix_ct" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "complete_onboarding"("p_handle" "text", "p_name" "text", "p_pix_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."complete_onboarding"("p_handle" "text", "p_name" "text", "p_pix_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."complete_onboarding"("p_handle" "text", "p_name" "text", "p_pix_ct" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."complete_onboarding"("p_handle" "text", "p_name" "text", "p_pix_ct" "bytea") TO "authenticated";


--
-- Name: consume_device_approval("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."consume_device_approval"("p_request_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_bundle bytea;
  v_request public.device_approval_requests%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.device_approval_requests
  SET consumed_at = now()
  WHERE id = p_request_id
    AND user_id = v_actor
    AND approved_at IS NOT NULL
    AND sealed_bundle IS NOT NULL
    AND consumed_at IS NULL
    AND cancelled_at IS NULL
    AND declined_at IS NULL
    AND expires_at > now()
  RETURNING sealed_bundle INTO v_bundle;

  IF FOUND THEN
    PERFORM public.broadcast_user_event(
      v_actor,
      'device_approval',
      jsonb_build_object('request_id', p_request_id)
    );

    RETURN jsonb_build_object(
      'status', 'approved',
      'sealedBundle', '\x' || encode(v_bundle, 'hex')
    );
  END IF;

  SELECT * INTO v_request
  FROM public.device_approval_requests r
  WHERE r.id = p_request_id AND r.user_id = v_actor;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
  END IF;

  IF v_request.consumed_at IS NOT NULL THEN
    IF v_request.sealed_bundle IS NOT NULL AND v_request.expires_at > now() THEN
      RETURN jsonb_build_object(
        'status', 'approved',
        'sealedBundle', '\x' || encode(v_request.sealed_bundle, 'hex')
      );
    END IF;

    UPDATE public.device_approval_requests
    SET sealed_bundle = NULL
    WHERE id = p_request_id AND sealed_bundle IS NOT NULL;

    RETURN jsonb_build_object('status', 'consumed', 'sealedBundle', NULL);
  END IF;

  IF v_request.cancelled_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'cancelled', 'sealedBundle', NULL);
  END IF;

  IF v_request.declined_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'declined', 'sealedBundle', NULL);
  END IF;

  IF v_request.expires_at <= now() THEN
    UPDATE public.device_approval_requests
    SET sealed_bundle = NULL
    WHERE id = p_request_id AND sealed_bundle IS NOT NULL;

    RETURN jsonb_build_object('status', 'expired', 'sealedBundle', NULL);
  END IF;

  RETURN jsonb_build_object('status', 'pending', 'sealedBundle', NULL);
END;
$$;


ALTER FUNCTION "public"."consume_device_approval"("p_request_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "consume_device_approval"("p_request_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."consume_device_approval"("p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."consume_device_approval"("p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."consume_device_approval"("p_request_id" "uuid") TO "authenticated";


--
-- Name: create_device_approval_request("text", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."create_device_approval_request"("p_device_label" "text", "p_commitment" "bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_label text;
  v_request_id uuid;
  v_expires_at timestamptz;
BEGIN
  v_actor := public.current_user_id();

  v_label := btrim(p_device_label);
  IF v_label IS NULL OR length(v_label) < 1 OR length(v_label) > 60
     OR p_commitment IS NULL OR octet_length(p_commitment) <> 32 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  IF NOT public.increment_rate_limit('device_approval.create', v_actor::text, 10, 3600) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'device_approval_rate_limited';
  END IF;

  DELETE FROM public.device_approval_requests
  WHERE user_id = v_actor AND expires_at <= now();

  INSERT INTO public.device_approval_requests
    (user_id, device_label, commitment, expires_at)
  VALUES
    (v_actor, v_label, p_commitment, now() + interval '10 minutes')
  RETURNING id, expires_at INTO v_request_id, v_expires_at;

  PERFORM public.broadcast_user_event(
    v_actor,
    'device_approval',
    jsonb_build_object('request_id', v_request_id)
  );

  RETURN jsonb_build_object('requestId', v_request_id, 'expiresAt', v_expires_at);
END;
$$;


ALTER FUNCTION "public"."create_device_approval_request"("p_device_label" "text", "p_commitment" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "create_device_approval_request"("p_device_label" "text", "p_commitment" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."create_device_approval_request"("p_device_label" "text", "p_commitment" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_device_approval_request"("p_device_label" "text", "p_commitment" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."create_device_approval_request"("p_device_label" "text", "p_commitment" "bytea") TO "authenticated";


--
-- Name: current_user_id(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."current_user_id"() RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_session_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(v_user_id::text, 27110200));
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_user_id AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'account_deleted';
  END IF;
  BEGIN
    v_session_id := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  EXCEPTION
    WHEN invalid_text_representation THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'session_revoked';
  END;
  IF v_session_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = v_session_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'session_revoked';
  END IF;
  RETURN v_user_id;
END;
$$;


ALTER FUNCTION "public"."current_user_id"() OWNER TO "postgres";

--
-- Name: FUNCTION "current_user_id"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."current_user_id"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_id"() TO "service_role";


--
-- Name: current_user_is_active(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."current_user_is_active"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = auth.uid() AND u.deleted_at IS NULL
  )
$$;


ALTER FUNCTION "public"."current_user_is_active"() OWNER TO "postgres";

--
-- Name: FUNCTION "current_user_is_active"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."current_user_is_active"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_is_active"() TO "service_role";
GRANT ALL ON FUNCTION "public"."current_user_is_active"() TO "authenticated";


--
-- Name: decline_device_approval("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."decline_device_approval"("p_request_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_request public.device_approval_requests%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.device_approval_requests
  SET declined_at = now(), sealed_bundle = NULL
  WHERE id = p_request_id
    AND user_id = v_actor
    AND consumed_at IS NULL
    AND cancelled_at IS NULL
    AND declined_at IS NULL
    AND expires_at > now();

  IF FOUND THEN
    PERFORM public.broadcast_user_event(
      v_actor,
      'device_approval',
      jsonb_build_object('request_id', p_request_id)
    );
    RETURN;
  END IF;

  SELECT * INTO v_request
  FROM public.device_approval_requests r
  WHERE r.id = p_request_id AND r.user_id = v_actor;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
  END IF;

  IF v_request.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
  END IF;

  UPDATE public.device_approval_requests
  SET sealed_bundle = NULL
  WHERE id = p_request_id AND user_id = v_actor AND sealed_bundle IS NOT NULL;
END;
$$;


ALTER FUNCTION "public"."decline_device_approval"("p_request_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "decline_device_approval"("p_request_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."decline_device_approval"("p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."decline_device_approval"("p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."decline_device_approval"("p_request_id" "uuid") TO "authenticated";


--
-- Name: delete_account("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."delete_account"("p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_deleted_at timestamptz;
  v_groups uuid[];
  v_keyring_groups uuid[];
  v_group_id uuid;
  v_room_id uuid;
  v_message_id uuid;
  v_handle text;
  v_constraint text;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 27110200));
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  SELECT COALESCE(array_agg(source.group_id ORDER BY source.group_id), ARRAY[]::uuid[]) INTO v_groups
  FROM (
    SELECT g.id AS group_id FROM public.groups g
    WHERE g.creator_id = p_user_id OR g.dm_user_a = p_user_id OR g.dm_user_b = p_user_id
    UNION
    SELECT gm.group_id FROM public.group_members gm WHERE gm.user_id = p_user_id
    UNION
    SELECT v.group_id FROM public.ledger_expense_versions v WHERE v.participant_user_ids @> ARRAY[p_user_id]
    UNION
    SELECT e.group_id FROM public.ledger_expenses e WHERE e.creator_id = p_user_id
    UNION
    SELECT s.group_id FROM public.ledger_settlements s
    WHERE (s.from_kind = 'user' AND s.from_id = p_user_id) OR s.to_user_id = p_user_id
    UNION
    SELECT lg.group_id FROM public.ledger_guests lg WHERE lg.claimed_by = p_user_id
    UNION
    SELECT m.group_id FROM public.chat_messages m WHERE m.sender_id = p_user_id
    UNION
    SELECT ev.group_id FROM public.group_events ev WHERE ev.actor_id = p_user_id OR ev.subject_user_id = p_user_id
  ) source;
  FOREACH v_group_id IN ARRAY v_groups LOOP
    PERFORM public.lock_group(v_group_id);
  END LOOP;

  FOR v_room_id IN
    SELECT r.id FROM public.assignment_rooms r
    WHERE r.host_user_id = p_user_id OR EXISTS (
      SELECT 1 FROM public.assignment_room_participants p WHERE p.room_id = r.id AND p.user_id = p_user_id
    ) ORDER BY r.id
  LOOP
    PERFORM 1 FROM public.assignment_rooms WHERE id = v_room_id FOR UPDATE;
  END LOOP;

  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;

  LOOP
    v_handle := 'deleted_' || encode(extensions.gen_random_bytes(11), 'hex');
    BEGIN
      UPDATE public.users SET
        name = 'Conta excluída', email = '', handle = v_handle,
        avatar_url = NULL, pix_ct = NULL,
        onboarded = false, is_bot = false,
        notification_preferences = '{"expenses":false,"settlements":false,"nudges":false,"groups":false,"messages":false}'::jsonb,
        deleted_at = COALESCE(deleted_at, now()), updated_at = now()
      WHERE id = p_user_id RETURNING deleted_at INTO v_deleted_at;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_constraint <> 'users_handle_key' THEN RAISE; END IF;
    END;
  END LOOP;

  UPDATE public.groups g SET creator_id = successor.user_id
  FROM LATERAL (
    SELECT gm.group_id, gm.user_id,
      row_number() OVER (PARTITION BY gm.group_id ORDER BY gm.accepted_at NULLS LAST, gm.created_at, gm.user_id) AS position
    FROM public.group_members gm
    JOIN public.users u ON u.id = gm.user_id
    WHERE gm.user_id <> p_user_id AND gm.status = 'accepted' AND u.deleted_at IS NULL
  ) successor
  WHERE g.creator_id = p_user_id AND successor.group_id = g.id AND successor.position = 1;

  UPDATE public.groups g SET rotation_required_at = now()
  WHERE g.current_epoch IS NOT NULL AND g.dm_closed_at IS NULL AND EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = g.id AND gm.user_id = p_user_id AND gm.status IN ('invited', 'accepted')
  );

  SELECT COALESCE(array_agg(g.id ORDER BY g.id), ARRAY[]::uuid[]) INTO v_keyring_groups
  FROM public.groups g
  WHERE g.id = ANY(v_groups) AND g.current_epoch IS NOT NULL AND g.dm_closed_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = g.id AND gm.user_id = p_user_id AND gm.status IN ('invited', 'accepted')
    );

  PERFORM realtime.send(
    jsonb_build_object('group_id', flagged_group_id),
    'keyring',
    'group:' || flagged_group_id::text,
    true
  )
  FROM unnest(v_keyring_groups) AS flagged_group_id;

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', gm.group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = ANY(v_keyring_groups) AND gm.status = 'invited';

  DELETE FROM public.group_member_pix WHERE user_id = p_user_id;
  DELETE FROM public.group_members WHERE user_id = p_user_id;
  UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
  WHERE created_by = p_user_id AND (is_active OR sealed_keyring IS NOT NULL);
  UPDATE guest_credentials.ledger_claim_tokens
  SET revoked_at = clock_timestamp(), sealed_keyring = NULL, sealed_preview = NULL
  WHERE created_by = p_user_id AND revoked_at IS NULL;
  DELETE FROM public.push_subscriptions WHERE user_id = p_user_id;
  DELETE FROM public.conversation_reads WHERE user_id = p_user_id;
  DELETE FROM public.vendor_charges WHERE user_id = p_user_id;
  DELETE FROM public.rate_limit_counters WHERE subject = p_user_id::text;
  DELETE FROM public.keyring_wraps WHERE recipient_id = p_user_id;
  DELETE FROM public.account_key_backups WHERE user_id = p_user_id;
  DELETE FROM public.device_approval_requests WHERE user_id = p_user_id;
  DELETE FROM public.account_devices WHERE user_id = p_user_id;

  UPDATE public.group_events SET notified_at = now()
  WHERE actor_id = p_user_id AND notified_at IS NULL;
  DELETE FROM public.user_blocks WHERE blocker_id = p_user_id OR blocked_id = p_user_id;
  DELETE FROM public.dm_opt_outs WHERE user_id = p_user_id OR other_user_id = p_user_id;

  DELETE FROM guest_credentials.assignment_room_members m
  USING public.assignment_room_participants p
  WHERE m.room_id = p.room_id AND m.participant_id = p.id AND p.user_id = p_user_id;

  WITH removed AS (
    DELETE FROM public.assignment_room_claims c
    USING public.assignment_room_participants p, public.assignment_rooms r
    WHERE c.room_id = p.room_id AND c.participant_id = p.id
      AND r.id = c.room_id AND r.status <> 'finalized' AND p.user_id = p_user_id
    RETURNING c.room_id, c.item_id
  )
  UPDATE public.assignment_room_items i SET revision = i.revision + 1
  WHERE EXISTS (SELECT 1 FROM removed x WHERE x.room_id = i.room_id AND x.item_id = i.id);

  PERFORM public.erase_room_participant_identity(p_user_id);

  FOR v_room_id IN
    SELECT r.id FROM public.assignment_rooms r
    WHERE r.host_user_id = p_user_id AND r.status <> 'finalized' ORDER BY r.id
  LOOP
    UPDATE public.assignment_rooms SET status = 'cancelled', closed_at = COALESCE(closed_at, now()), revision = revision + 1
    WHERE id = v_room_id;
    PERFORM public.broadcast_assignment_room(v_room_id);
    DELETE FROM public.assignment_rooms WHERE id = v_room_id;
  END LOOP;

  UPDATE public.assignment_rooms SET room_owner_key_ct = NULL
  WHERE host_user_id = p_user_id AND room_owner_key_ct IS NOT NULL;

  FOR v_room_id IN
    SELECT DISTINCT p.room_id FROM public.assignment_room_participants p
    WHERE p.user_id = p_user_id ORDER BY p.room_id
  LOOP
    UPDATE public.assignment_rooms SET revision = revision + 1 WHERE id = v_room_id;
    PERFORM public.broadcast_assignment_room(v_room_id);
  END LOOP;

  FOR v_message_id IN
    SELECT m.id FROM public.chat_messages m
    WHERE m.sender_id = p_user_id AND m.erased_at IS NULL
    ORDER BY m.group_id, m.created_at, m.id
  LOOP
    PERFORM public.erase_chat_message_content(v_message_id);
  END LOOP;

  DELETE FROM realtime.messages r
  WHERE CASE WHEN r.event IN ('message', 'sealed_message') THEN
    r.payload -> 'message' ->> 'senderId' = p_user_id::text
    AND (r.payload -> 'message' ->> 'content' IS NOT NULL
         OR r.payload -> 'message' ->> 'ct' IS NOT NULL)
  ELSE
    r.inserted_at < now() AND r.payload::text LIKE '%' || p_user_id::text || '%'
  END;

  FOREACH v_group_id IN ARRAY v_groups LOOP
    PERFORM public.broadcast_user(gm.user_id, v_group_id)
    FROM public.group_members gm WHERE gm.group_id = v_group_id;
    PERFORM realtime.send(jsonb_build_object('group_id', v_group_id),
      'chat_activity', 'group:' || v_group_id::text, true);
  END LOOP;
  RETURN jsonb_build_object('userId', p_user_id, 'deletedAt', to_jsonb(v_deleted_at));
END;
$$;


ALTER FUNCTION "public"."delete_account"("p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "delete_account"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."delete_account"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_account"("p_user_id" "uuid") TO "service_role";


--
-- Name: delete_account_key_backup("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."delete_account_key_backup"("p_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  DELETE FROM public.account_key_backups b
  WHERE b.id = p_id AND b.user_id = v_actor;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'backup_not_found';
  END IF;
END;
$$;


ALTER FUNCTION "public"."delete_account_key_backup"("p_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "delete_account_key_backup"("p_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."delete_account_key_backup"("p_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_account_key_backup"("p_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."delete_account_key_backup"("p_id" "uuid") TO "authenticated";


--
-- Name: fulfill_device_approval("uuid", "bytea", integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."fulfill_device_approval"("p_request_id" "uuid", "p_sealed_bundle" "bytea", "p_account_generation" integer) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_request public.device_approval_requests%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL
     OR p_sealed_bundle IS NULL
     OR octet_length(p_sealed_bundle) < 1
     OR octet_length(p_sealed_bundle) > 1024
     OR p_account_generation IS NULL OR p_account_generation < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  -- Account-key writers take this lock before superseding a generation, so the
  -- active check below holds until this transaction commits.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM 1 FROM public.users u WHERE u.id = v_actor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.device_approval_requests r
    WHERE r.id = p_request_id AND r.user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor
      AND ak.generation = p_account_generation
      AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  UPDATE public.device_approval_requests
  SET approved_at = now(), sealed_bundle = p_sealed_bundle
  WHERE id = p_request_id
    AND user_id = v_actor
    AND ephemeral_public_key IS NOT NULL
    AND sealed_bundle IS NULL
    AND consumed_at IS NULL
    AND cancelled_at IS NULL
    AND declined_at IS NULL
    AND expires_at > now();

  IF NOT FOUND THEN
    SELECT * INTO v_request
    FROM public.device_approval_requests r
    WHERE r.id = p_request_id AND r.user_id = v_actor;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
    ELSIF v_request.consumed_at IS NOT NULL
       OR v_request.cancelled_at IS NOT NULL
       OR v_request.declined_at IS NOT NULL
       OR v_request.expires_at <= now() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    ELSIF v_request.ephemeral_public_key IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    END IF;
  END IF;

  PERFORM public.broadcast_user_event(
    v_actor,
    'device_approval',
    jsonb_build_object('request_id', p_request_id)
  );
END;
$$;


ALTER FUNCTION "public"."fulfill_device_approval"("p_request_id" "uuid", "p_sealed_bundle" "bytea", "p_account_generation" integer) OWNER TO "postgres";

--
-- Name: FUNCTION "fulfill_device_approval"("p_request_id" "uuid", "p_sealed_bundle" "bytea", "p_account_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."fulfill_device_approval"("p_request_id" "uuid", "p_sealed_bundle" "bytea", "p_account_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."fulfill_device_approval"("p_request_id" "uuid", "p_sealed_bundle" "bytea", "p_account_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."fulfill_device_approval"("p_request_id" "uuid", "p_sealed_bundle" "bytea", "p_account_generation" integer) TO "authenticated";


--
-- Name: get_account_keys("uuid"[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_account_keys"("p_user_ids" "uuid"[]) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_user_ids IS NULL OR cardinality(p_user_ids) > 100 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT public.increment_rate_limit('account_keys.read', v_actor::text, 120, 60) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'keys_rate_limited';
  END IF;

  RETURN (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'userId', ak.user_id,
          'generation', ak.generation,
          'identityPublicKey', '\x' || encode(ak.identity_public_key, 'hex'),
          'encryptionPublicKey', '\x' || encode(ak.encryption_public_key, 'hex'),
          'endorsement', CASE WHEN ak.endorsement IS NULL THEN NULL
            ELSE '\x' || encode(ak.endorsement, 'hex') END,
          'createdAt', ak.created_at,
          'supersededAt', ak.superseded_at
        )
        ORDER BY ak.user_id, ak.generation
      ),
      '[]'::jsonb
    )
    FROM public.account_keys ak
    JOIN public.users u ON u.id = ak.user_id
    WHERE ak.user_id = ANY(p_user_ids)
      AND (
        ak.user_id = v_actor
        OR (
          u.deleted_at IS NULL
          AND EXISTS (
            SELECT 1
            FROM public.group_members mine
            JOIN public.group_members theirs
              ON theirs.group_id = mine.group_id
             AND theirs.user_id = ak.user_id
             AND theirs.status IN ('invited', 'accepted')
            WHERE mine.user_id = v_actor
              AND mine.status IN ('invited', 'accepted')
          )
        )
        OR (
          u.deleted_at IS NULL
          AND EXISTS (
            SELECT 1
            FROM public.assignment_rooms r
            JOIN public.assignment_room_participants p ON p.room_id = r.id
            WHERE r.host_user_id = v_actor
              AND r.status IN ('open', 'closed')
              AND p.user_id = ak.user_id
              AND p.removed_at IS NULL
          )
        )
        OR EXISTS (
          SELECT 1
          FROM public.group_members mine
          WHERE mine.user_id = v_actor
            AND mine.status = 'accepted'
            AND EXISTS (
              SELECT 1
              FROM public.chat_messages m
              WHERE m.group_id = mine.group_id
                AND m.sender_id = ak.user_id
                AND m.ct IS NOT NULL
                AND NOT EXISTS (
                  SELECT 1 FROM public.user_blocks b
                  WHERE b.blocker_id = v_actor AND b.blocked_id = m.sender_id
                )
            )
        )
        OR EXISTS (
          SELECT 1
          FROM public.group_members mine
          WHERE mine.user_id = v_actor
            AND mine.status IN ('invited', 'accepted')
            AND (
              EXISTS (
                SELECT 1
                FROM public.ledger_expense_versions f
                WHERE f.group_id = mine.group_id
                  AND f.author_id = ak.user_id
              )
              OR EXISTS (
                SELECT 1
                FROM public.ledger_settlements f
                WHERE f.group_id = mine.group_id
                  AND (f.author_id = ak.user_id OR f.void_author_id = ak.user_id)
              )
              OR EXISTS (
                SELECT 1
                FROM public.group_epochs f
                WHERE f.group_id = mine.group_id
                  AND f.created_by = ak.user_id
                  AND f.creator_generation IS NOT NULL
              )
            )
        )
      )
  );
END;
$$;


ALTER FUNCTION "public"."get_account_keys"("p_user_ids" "uuid"[]) OWNER TO "postgres";

--
-- Name: FUNCTION "get_account_keys"("p_user_ids" "uuid"[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_account_keys"("p_user_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_account_keys"("p_user_ids" "uuid"[]) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_account_keys"("p_user_ids" "uuid"[]) TO "authenticated";


--
-- Name: get_device_approval("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_device_approval"("p_request_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_request public.device_approval_requests%ROWTYPE;
  v_status text;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_request
  FROM public.device_approval_requests r
  WHERE r.id = p_request_id AND r.user_id = v_actor;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
  END IF;

  IF v_request.consumed_at IS NOT NULL THEN
    v_status := 'consumed';
  ELSIF v_request.cancelled_at IS NOT NULL THEN
    v_status := 'cancelled';
  ELSIF v_request.declined_at IS NOT NULL THEN
    v_status := 'declined';
  ELSIF v_request.expires_at <= now() THEN
    v_status := 'expired';
  ELSIF v_request.sealed_bundle IS NOT NULL THEN
    v_status := 'approved';
  ELSIF v_request.ephemeral_public_key IS NOT NULL THEN
    v_status := 'awaiting_bundle';
  ELSIF v_request.approver_nonce IS NOT NULL THEN
    v_status := 'awaiting_reveal';
  ELSE
    v_status := 'awaiting_approver';
  END IF;

  RETURN jsonb_build_object(
    'status', v_status,
    'approverNonce',
      CASE WHEN v_request.approver_nonce IS NULL
        THEN NULL ELSE '\x' || encode(v_request.approver_nonce, 'hex') END
  );
END;
$$;


ALTER FUNCTION "public"."get_device_approval"("p_request_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "get_device_approval"("p_request_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_device_approval"("p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_device_approval"("p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_device_approval"("p_request_id" "uuid") TO "authenticated";


--
-- Name: get_my_profile(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_my_profile"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_user_id uuid;
BEGIN
  v_user_id := current_user_id();
  RETURN ledger_me_json(v_user_id);
END;
$$;


ALTER FUNCTION "public"."get_my_profile"() OWNER TO "postgres";

--
-- Name: FUNCTION "get_my_profile"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_my_profile"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_profile"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_profile"() TO "authenticated";


--
-- Name: get_user_blocks(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_user_blocks"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();
  RETURN COALESCE((
    SELECT jsonb_agg(public.ledger_user_profile_json(b.blocked_id) ORDER BY b.created_at DESC, b.blocked_id)
    FROM public.user_blocks b WHERE b.blocker_id = v_actor
  ), '[]'::jsonb);
END;
$$;


ALTER FUNCTION "public"."get_user_blocks"() OWNER TO "postgres";

--
-- Name: FUNCTION "get_user_blocks"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_user_blocks"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_user_blocks"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_user_blocks"() TO "authenticated";


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
DECLARE
  generated_handle TEXT;
  base TEXT;
  retry_stem TEXT;
  fallback_stem TEXT;
  raw_name TEXT;
  user_name TEXT;
  attempt INT := 0;
  v_constraint TEXT;
BEGIN
  raw_name := COALESCE(
    NULLIF(NEW.raw_user_meta_data->>'full_name', ''),
    NULLIF(NEW.raw_user_meta_data->>'name', '')
  );

  IF raw_name IS NULL THEN
    base := 'usuario';
  ELSE
    base := left(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            regexp_replace(
              translate(
                lower(raw_name),
                'àáâãäåçèéêëìíîïñòóôõöùúûüýÿŉāăąćĉċčďēĕėęěĝğġģĥĩīĭįĵķĺļľńņňōŏőŕŗřśŝşšţťũūŭůűųŵŷźżž',
                'aaaaaaceeeeiiiinooooouuuuyynaaaccccdeeeeegggghiiiijklllnnnooorrrssssttuuuuuuwyzzz'
              ),
              '[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', '_', 'g'
            ),
            '[^a-z0-9_]', '', 'g'
          ),
          '_+', '_', 'g'
        ),
        '^_+|_+$', '', 'g'
      ),
      30
    );
  END IF;

  IF char_length(base) < 3 THEN
    base := 'usuario';
  END IF;
  IF public.is_reserved_handle(base) THEN
    base := 'usuario';
  END IF;

  user_name := COALESCE(
    NULLIF(NEW.raw_user_meta_data->>'full_name', ''),
    NULLIF(split_part(NEW.email, '@', 1), ''),
    'user'
  );
  user_name := left(user_name, 80);

  retry_stem := left(base, 26);
  IF public.is_reserved_handle(retry_stem) THEN
    retry_stem := 'usuario';
  END IF;
  fallback_stem := left(base, 22);
  IF public.is_reserved_handle(fallback_stem) THEN
    fallback_stem := 'usuario';
  END IF;

  LOOP
    IF generated_handle IS NULL THEN
      IF attempt = 0 THEN
        generated_handle := base;
      ELSIF attempt <= 20 THEN
        generated_handle := retry_stem || (1000 + floor(random() * 9000))::int::text;
      ELSE
        generated_handle := fallback_stem || (100000 + floor(random() * 900000))::int::text;
      END IF;
      attempt := attempt + 1;
      IF EXISTS (SELECT 1 FROM public.users WHERE handle = generated_handle)
         OR public.is_reserved_handle(generated_handle) THEN
        generated_handle := NULL;
      END IF;
    END IF;
    IF generated_handle IS NULL THEN
      CONTINUE;
    END IF;
    BEGIN
      INSERT INTO public.users (id, email, handle, name, avatar_url)
      VALUES (
        NEW.id,
        NEW.email,
        generated_handle,
        user_name,
        NEW.raw_user_meta_data->>'avatar_url'
      );
      RETURN NEW;
    EXCEPTION
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint <> 'users_handle_key' THEN
          RAISE;
        END IF;
        generated_handle := NULL;
    END;
  END LOOP;
END;
$_$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";

--
-- Name: FUNCTION "handle_new_user"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."handle_new_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";


--
-- Name: is_reserved_handle("text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."is_reserved_handle"("p_handle" "text") RETURNS boolean
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
WITH norms AS (
  SELECT
    regexp_replace(lower(p_handle), '[0-9_]', '', 'g') AS plain,
    regexp_replace(translate(lower(p_handle), '013457', 'oieast'), '[0-9_]', '', 'g') AS leet
)
SELECT n.plain IN (
  'admin', 'administrador', 'suporte', 'support', 'ajuda', 'help',
  'dividimos', 'oficial', 'official', 'staff', 'equipe', 'sistema',
  'system', 'root', 'moderador', 'moderator', 'seguranca', 'security',
  'pix', 'bacen', 'bancocentral'
) OR n.leet IN (
  'admin', 'administrador', 'suporte', 'support', 'ajuda', 'help',
  'dividimos', 'oficial', 'official', 'staff', 'equipe', 'sistema',
  'system', 'root', 'moderador', 'moderator', 'seguranca', 'security',
  'pix', 'bacen', 'bancocentral'
) OR n.plain LIKE ANY (ARRAY[
  'admin%', 'suporte%', 'support%', 'atendimento%', 'staff%',
  'moderador%', 'moderator%', 'seguranca%', 'security%'
]) OR n.leet LIKE ANY (ARRAY[
  'admin%', 'suporte%', 'support%', 'atendimento%', 'staff%',
  'moderador%', 'moderator%', 'seguranca%', 'security%'
]) OR position('dividimo' in n.plain) > 0
   OR position('dividimo' in n.leet) > 0
   OR EXISTS (
  SELECT 1
  FROM unnest(string_to_array(lower(p_handle), '_')) AS t(token)
  WHERE regexp_replace(t.token, '[0-9_]', '', 'g') IN (
    'admin', 'suporte', 'support', 'staff', 'moderador', 'moderator',
    'atendimento', 'seguranca', 'security', 'pix', 'bacen', 'bancocentral',
    'dividimos'
  ) OR regexp_replace(translate(t.token, '013457', 'oieast'), '[0-9_]', '', 'g') IN (
    'admin', 'suporte', 'support', 'staff', 'moderador', 'moderator',
    'atendimento', 'seguranca', 'security', 'pix', 'bacen', 'bancocentral',
    'dividimos'
  )
)
FROM norms n
$$;


ALTER FUNCTION "public"."is_reserved_handle"("p_handle" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "is_reserved_handle"("p_handle" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."is_reserved_handle"("p_handle" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_reserved_handle"("p_handle" "text") TO "service_role";


--
-- Name: list_account_key_backups(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."list_account_key_backups"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  RETURN (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', b.id,
          'generation', b.generation,
          'credentialIdDigest', '\x' || encode(b.credential_id_digest, 'hex'),
          'sealedBundle', '\x' || encode(b.sealed_bundle, 'hex'),
          'createdAt', b.created_at
        ) ORDER BY b.created_at, b.id
      ),
      '[]'::jsonb
    )
    FROM public.account_key_backups b
    WHERE b.user_id = v_actor
      AND b.generation = (
        SELECT ak.generation
        FROM public.account_keys ak
        WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL
      )
  );
END;
$$;


ALTER FUNCTION "public"."list_account_key_backups"() OWNER TO "postgres";

--
-- Name: FUNCTION "list_account_key_backups"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_account_key_backups"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_account_key_backups"() TO "service_role";
GRANT ALL ON FUNCTION "public"."list_account_key_backups"() TO "authenticated";


--
-- Name: list_device_approval_requests(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."list_device_approval_requests"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  RETURN (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'deviceLabel', r.device_label,
          'commitment', '\x' || encode(r.commitment, 'hex'),
          'approverNonce',
            CASE WHEN r.approver_nonce IS NULL
              THEN NULL ELSE '\x' || encode(r.approver_nonce, 'hex') END,
          'ephemeralPublicKey',
            CASE WHEN r.ephemeral_public_key IS NULL
              THEN NULL ELSE '\x' || encode(r.ephemeral_public_key, 'hex') END,
          'requesterNonce',
            CASE WHEN r.requester_nonce IS NULL
              THEN NULL ELSE '\x' || encode(r.requester_nonce, 'hex') END,
          'createdAt', r.created_at,
          'expiresAt', r.expires_at
        ) ORDER BY r.created_at, r.id
      ),
      '[]'::jsonb
    )
    FROM public.device_approval_requests r
    WHERE r.user_id = v_actor
      AND r.sealed_bundle IS NULL
      AND r.consumed_at IS NULL
      AND r.cancelled_at IS NULL
      AND r.declined_at IS NULL
      AND r.expires_at > now()
  );
END;
$$;


ALTER FUNCTION "public"."list_device_approval_requests"() OWNER TO "postgres";

--
-- Name: FUNCTION "list_device_approval_requests"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_device_approval_requests"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_device_approval_requests"() TO "service_role";
GRANT ALL ON FUNCTION "public"."list_device_approval_requests"() TO "authenticated";


--
-- Name: list_my_devices(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."list_my_devices"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  RETURN (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', d.id,
          'label', d.label,
          'createdAt', d.created_at,
          'lastSeenAt', d.last_seen_at,
          'revokedAt', d.revoked_at,
          'current', COALESCE(d.session_id = (auth.jwt() ->> 'session_id')::uuid, false)
            AND d.revoked_at IS NULL
        ) ORDER BY d.created_at, d.id
      ),
      '[]'::jsonb
    )
    FROM public.account_devices d
    WHERE d.user_id = v_actor
  );
END;
$$;


ALTER FUNCTION "public"."list_my_devices"() OWNER TO "postgres";

--
-- Name: FUNCTION "list_my_devices"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_my_devices"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_my_devices"() TO "service_role";
GRANT ALL ON FUNCTION "public"."list_my_devices"() TO "authenticated";


--
-- Name: lookup_user_by_handle("text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."lookup_user_by_handle"("p_handle" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_out jsonb;
BEGIN
  -- Handles are derived from the email local-part at signup, so a
  -- pre-onboarding handle is guessable. Until the user completes public
  -- profile setup, their OAuth name and avatar are not discoverable.
  SELECT COALESCE(public.ledger_user_profile_json(u.id), 'null'::jsonb) INTO v_out
  FROM public.users u
  WHERE u.handle = lower(trim(p_handle))
    AND u.onboarded
    AND u.deleted_at IS NULL;
  RETURN COALESCE(v_out, 'null'::jsonb);
END;
$$;


ALTER FUNCTION "public"."lookup_user_by_handle"("p_handle" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "lookup_user_by_handle"("p_handle" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."lookup_user_by_handle"("p_handle" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."lookup_user_by_handle"("p_handle" "text") TO "service_role";


--
-- Name: register_account_keys("bytea", "bytea", "bytea", "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."register_account_keys"("p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea" DEFAULT NULL::"bytea", "p_device_label" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_label text;
  v_generation integer;
  v_device_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_identity_public_key IS NULL OR octet_length(p_identity_public_key) <> 32
     OR p_encryption_public_key IS NULL OR octet_length(p_encryption_public_key) <> 32
     OR (p_endorsement IS NOT NULL AND octet_length(p_endorsement) <> 64) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_label := btrim(p_device_label);
  IF v_label IS NULL OR length(v_label) < 1 OR length(v_label) > 60 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM public.assert_live_device_session(v_actor);

  IF NOT public.increment_rate_limit('account_keys.register', v_actor::text, 10, 86400) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'keys_rate_limited';
  END IF;

  SELECT COALESCE(max(ak.generation), 0) + 1 INTO v_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor;

  UPDATE public.account_keys SET superseded_at = now()
  WHERE user_id = v_actor AND superseded_at IS NULL;

  INSERT INTO public.account_keys (user_id, generation, identity_public_key, encryption_public_key, endorsement)
  VALUES (v_actor, v_generation, p_identity_public_key, p_encryption_public_key, p_endorsement);

  INSERT INTO public.account_devices (user_id, label, session_id)
  VALUES (v_actor, v_label, (auth.jwt() ->> 'session_id')::uuid)
  ON CONFLICT (user_id, session_id) WHERE session_id IS NOT NULL
  DO UPDATE SET label = EXCLUDED.label
  RETURNING id INTO v_device_id;

  PERFORM realtime.send(
    jsonb_build_object('group_id', affected.group_id),
    'keyring',
    'group:' || affected.group_id::text,
    true
  )
  FROM (
    SELECT g.id AS group_id
    FROM public.groups g
    WHERE g.current_epoch IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = g.id AND gm.user_id = v_actor
          AND gm.status IN ('invited', 'accepted')
      )
  ) AS affected;

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', gm.group_id)
  )
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id AND g.current_epoch IS NOT NULL
  WHERE gm.status = 'invited'
    AND EXISTS (
      SELECT 1 FROM public.group_members actor_gm
      WHERE actor_gm.group_id = gm.group_id AND actor_gm.user_id = v_actor
        AND actor_gm.status IN ('invited', 'accepted')
    );

  RETURN jsonb_build_object('generation', v_generation, 'deviceId', v_device_id);
END;
$$;


ALTER FUNCTION "public"."register_account_keys"("p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_device_label" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "register_account_keys"("p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_device_label" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."register_account_keys"("p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_device_label" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."register_account_keys"("p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_device_label" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."register_account_keys"("p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_device_label" "text") TO "authenticated";


--
-- Name: register_device("text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."register_device"("p_label" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_label text;
  v_session_id uuid;
  v_device_id uuid;
BEGIN
  v_actor := public.current_user_id();

  v_label := btrim(p_label);
  IF v_label IS NULL OR length(v_label) < 1 OR length(v_label) > 60 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM public.assert_live_device_session(v_actor);

  v_session_id := (auth.jwt() ->> 'session_id')::uuid;

  UPDATE public.account_devices d
  SET label = v_label
  WHERE d.user_id = v_actor AND d.session_id = v_session_id AND d.revoked_at IS NULL
  RETURNING d.id INTO v_device_id;

  IF FOUND THEN
    RETURN jsonb_build_object('deviceId', v_device_id);
  END IF;

  IF (
    SELECT count(*)
    FROM public.account_devices d
    WHERE d.user_id = v_actor AND d.revoked_at IS NULL
  ) >= 20 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'too_many_devices';
  END IF;

  INSERT INTO public.account_devices (user_id, label, session_id)
  VALUES (v_actor, v_label, v_session_id)
  ON CONFLICT (user_id, session_id) WHERE session_id IS NOT NULL
  DO UPDATE SET label = EXCLUDED.label
  RETURNING id INTO v_device_id;

  RETURN jsonb_build_object('deviceId', v_device_id);
END;
$$;


ALTER FUNCTION "public"."register_device"("p_label" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "register_device"("p_label" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."register_device"("p_label" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."register_device"("p_label" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."register_device"("p_label" "text") TO "authenticated";


--
-- Name: respond_device_approval("uuid", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."respond_device_approval"("p_request_id" "uuid", "p_approver_nonce" "bytea") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_request public.device_approval_requests%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL
     OR p_approver_nonce IS NULL
     OR octet_length(p_approver_nonce) <> 32 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.device_approval_requests
  SET approver_nonce = p_approver_nonce
  WHERE id = p_request_id
    AND user_id = v_actor
    AND approver_nonce IS NULL
    AND consumed_at IS NULL
    AND cancelled_at IS NULL
    AND declined_at IS NULL
    AND expires_at > now();

  IF NOT FOUND THEN
    SELECT * INTO v_request
    FROM public.device_approval_requests r
    WHERE r.id = p_request_id AND r.user_id = v_actor;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
    ELSIF v_request.consumed_at IS NOT NULL
       OR v_request.cancelled_at IS NOT NULL
       OR v_request.declined_at IS NOT NULL
       OR v_request.expires_at <= now() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    ELSIF v_request.approver_nonce IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    END IF;
  END IF;

  PERFORM public.broadcast_user_event(
    v_actor,
    'device_approval',
    jsonb_build_object('request_id', p_request_id)
  );
END;
$$;


ALTER FUNCTION "public"."respond_device_approval"("p_request_id" "uuid", "p_approver_nonce" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "respond_device_approval"("p_request_id" "uuid", "p_approver_nonce" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."respond_device_approval"("p_request_id" "uuid", "p_approver_nonce" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."respond_device_approval"("p_request_id" "uuid", "p_approver_nonce" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."respond_device_approval"("p_request_id" "uuid", "p_approver_nonce" "bytea") TO "authenticated";


--
-- Name: reveal_device_approval("uuid", "bytea", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."reveal_device_approval"("p_request_id" "uuid", "p_ephemeral_public_key" "bytea", "p_requester_nonce" "bytea") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_request public.device_approval_requests%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_request_id IS NULL
     OR p_ephemeral_public_key IS NULL OR octet_length(p_ephemeral_public_key) <> 32
     OR p_requester_nonce IS NULL OR octet_length(p_requester_nonce) <> 32 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.device_approval_requests
  SET ephemeral_public_key = p_ephemeral_public_key,
      requester_nonce = p_requester_nonce
  WHERE id = p_request_id
    AND user_id = v_actor
    AND approver_nonce IS NOT NULL
    AND ephemeral_public_key IS NULL
    AND consumed_at IS NULL
    AND cancelled_at IS NULL
    AND declined_at IS NULL
    AND expires_at > now();

  IF NOT FOUND THEN
    SELECT * INTO v_request
    FROM public.device_approval_requests r
    WHERE r.id = p_request_id AND r.user_id = v_actor;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_not_found';
    ELSIF v_request.consumed_at IS NOT NULL
       OR v_request.cancelled_at IS NOT NULL
       OR v_request.declined_at IS NOT NULL
       OR v_request.expires_at <= now() THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    ELSIF v_request.approver_nonce IS NULL OR v_request.ephemeral_public_key IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
    END IF;
  END IF;

  PERFORM public.broadcast_user_event(
    v_actor,
    'device_approval',
    jsonb_build_object('request_id', p_request_id)
  );
END;
$$;


ALTER FUNCTION "public"."reveal_device_approval"("p_request_id" "uuid", "p_ephemeral_public_key" "bytea", "p_requester_nonce" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "reveal_device_approval"("p_request_id" "uuid", "p_ephemeral_public_key" "bytea", "p_requester_nonce" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."reveal_device_approval"("p_request_id" "uuid", "p_ephemeral_public_key" "bytea", "p_requester_nonce" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reveal_device_approval"("p_request_id" "uuid", "p_ephemeral_public_key" "bytea", "p_requester_nonce" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."reveal_device_approval"("p_request_id" "uuid", "p_ephemeral_public_key" "bytea", "p_requester_nonce" "bytea") TO "authenticated";


--
-- Name: revoke_device("uuid", "bytea", "bytea", "bytea", integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."revoke_device"("p_device_id" "uuid", "p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_expected_generation" integer) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_session_id uuid;
  v_current_session uuid;
  v_revoked_at timestamptz;
  v_groups uuid[];
  v_flagged uuid[];
  v_group_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_device_id IS NULL
     OR p_identity_public_key IS NULL OR octet_length(p_identity_public_key) <> 32
     OR p_encryption_public_key IS NULL OR octet_length(p_encryption_public_key) <> 32
     OR p_endorsement IS NULL OR octet_length(p_endorsement) <> 64
     OR p_expected_generation IS NULL OR p_expected_generation < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT COALESCE(array_agg(g.id ORDER BY g.id), ARRAY[]::uuid[]) INTO v_groups
  FROM public.groups g
  WHERE EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = g.id AND gm.user_id = v_actor
      AND gm.status IN ('invited', 'accepted')
  );

  FOREACH v_group_id IN ARRAY v_groups LOOP
    PERFORM public.lock_group(v_group_id);
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM public.assert_live_device_session(v_actor);

  SELECT d.session_id, d.revoked_at INTO v_session_id, v_revoked_at
  FROM public.account_devices d
  WHERE d.id = p_device_id AND d.user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'device_not_found';
  END IF;

  v_current_session := (auth.jwt() ->> 'session_id')::uuid;
  IF v_session_id IS NOT NULL AND v_session_id = v_current_session THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  IF v_revoked_at IS NOT NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_expected_generation
      AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  UPDATE public.account_keys SET superseded_at = now()
  WHERE user_id = v_actor AND superseded_at IS NULL;

  INSERT INTO public.account_keys (user_id, generation, identity_public_key, encryption_public_key, endorsement)
  VALUES (v_actor, p_expected_generation + 1, p_identity_public_key, p_encryption_public_key, p_endorsement);

  IF v_session_id IS NOT NULL THEN
    DELETE FROM auth.sessions WHERE id = v_session_id;
  END IF;

  UPDATE public.account_devices SET revoked_at = now()
  WHERE id = p_device_id AND user_id = v_actor;

  SELECT COALESCE(array_agg(g.id ORDER BY g.id), ARRAY[]::uuid[]) INTO v_flagged
  FROM public.groups g
  WHERE g.id = ANY(v_groups) AND g.current_epoch IS NOT NULL AND g.dm_closed_at IS NULL;

  UPDATE public.groups SET rotation_required_at = now()
  WHERE id = ANY(v_flagged);

  PERFORM realtime.send(
    jsonb_build_object('group_id', flagged_group_id),
    'keyring',
    'group:' || flagged_group_id::text,
    true
  )
  FROM unnest(v_flagged) AS flagged_group_id;

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', gm.group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = ANY(v_flagged) AND gm.status = 'invited';
END;
$$;


ALTER FUNCTION "public"."revoke_device"("p_device_id" "uuid", "p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_expected_generation" integer) OWNER TO "postgres";

--
-- Name: FUNCTION "revoke_device"("p_device_id" "uuid", "p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_expected_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."revoke_device"("p_device_id" "uuid", "p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_expected_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."revoke_device"("p_device_id" "uuid", "p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_expected_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."revoke_device"("p_device_id" "uuid", "p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_expected_generation" integer) TO "authenticated";


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_updated_at"() OWNER TO "postgres";

--
-- Name: FUNCTION "set_updated_at"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."set_updated_at"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "service_role";


--
-- Name: store_account_key_backup(integer, "bytea", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."store_account_key_backup"("p_generation" integer, "p_credential_id_digest" "bytea", "p_sealed_bundle" "bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_active_generation integer;
  v_backup_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_generation IS NULL OR p_generation < 1
     OR p_credential_id_digest IS NULL OR octet_length(p_credential_id_digest) <> 32
     OR p_sealed_bundle IS NULL OR octet_length(p_sealed_bundle) < 1
     OR octet_length(p_sealed_bundle) > 1024 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM public.assert_live_device_session(v_actor);

  SELECT ak.generation INTO v_active_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  IF p_generation <> v_active_generation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  DELETE FROM public.account_key_backups b
  WHERE b.user_id = v_actor AND b.generation <> v_active_generation;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_key_backups b
    WHERE b.user_id = v_actor AND b.credential_id_digest = p_credential_id_digest
  )
     AND (
       SELECT count(*) FROM public.account_key_backups b
       WHERE b.user_id = v_actor
     ) >= 10 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'too_many_backups';
  END IF;

  INSERT INTO public.account_key_backups
    (user_id, generation, credential_id_digest, sealed_bundle)
  VALUES
    (v_actor, v_active_generation, p_credential_id_digest, p_sealed_bundle)
  ON CONFLICT (user_id, credential_id_digest) DO UPDATE
    SET generation = EXCLUDED.generation,
        sealed_bundle = EXCLUDED.sealed_bundle
  RETURNING id INTO v_backup_id;

  RETURN jsonb_build_object('id', v_backup_id);
END;
$$;


ALTER FUNCTION "public"."store_account_key_backup"("p_generation" integer, "p_credential_id_digest" "bytea", "p_sealed_bundle" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "store_account_key_backup"("p_generation" integer, "p_credential_id_digest" "bytea", "p_sealed_bundle" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."store_account_key_backup"("p_generation" integer, "p_credential_id_digest" "bytea", "p_sealed_bundle" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."store_account_key_backup"("p_generation" integer, "p_credential_id_digest" "bytea", "p_sealed_bundle" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."store_account_key_backup"("p_generation" integer, "p_credential_id_digest" "bytea", "p_sealed_bundle" "bytea") TO "authenticated";


--
-- Name: touch_device("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."touch_device"("p_device_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_device_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.account_devices
  SET last_seen_at = now()
  WHERE id = p_device_id AND user_id = v_actor AND revoked_at IS NULL
    AND session_id = (auth.jwt() ->> 'session_id')::uuid;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'device_not_found';
  END IF;
END;
$$;


ALTER FUNCTION "public"."touch_device"("p_device_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "touch_device"("p_device_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."touch_device"("p_device_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."touch_device"("p_device_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."touch_device"("p_device_id" "uuid") TO "authenticated";


--
-- Name: unblock_user("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."unblock_user"("p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();
  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM 1 FROM public.users WHERE id = v_actor FOR NO KEY UPDATE;
  DELETE FROM public.user_blocks WHERE blocker_id = v_actor AND blocked_id = p_user_id;
  PERFORM realtime.send('{}'::jsonb, 'blocks_changed', 'user:' || v_actor::text, true);
  RETURN public.get_user_blocks();
END;
$$;


ALTER FUNCTION "public"."unblock_user"("p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "unblock_user"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."unblock_user"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."unblock_user"("p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."unblock_user"("p_user_id" "uuid") TO "authenticated";


--
-- Name: update_profile("text", "text", "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."update_profile"("p_name" "text" DEFAULT NULL::"text", "p_handle" "text" DEFAULT NULL::"text", "p_notification_preferences" "jsonb" DEFAULT NULL::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid;
  v_name text;
  v_handle text;
  v_user public.users;
BEGIN
  v_actor := public.current_user_id();

  IF p_name IS NOT NULL THEN
    v_name := btrim(p_name);
    IF length(v_name) < 1 OR length(v_name) > 80 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_name';
    END IF;
  END IF;

  IF p_handle IS NOT NULL THEN
    v_handle := lower(btrim(p_handle));
    IF v_handle !~ '^[a-z0-9_]{3,30}$' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_handle';
    END IF;
  END IF;

  IF p_notification_preferences IS NOT NULL THEN
    IF jsonb_typeof(p_notification_preferences) <> 'object' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_notification_preferences';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM jsonb_object_keys(p_notification_preferences) AS k(key)
      WHERE k.key NOT IN ('expenses', 'settlements', 'nudges', 'groups', 'messages')
        OR jsonb_typeof(p_notification_preferences -> k.key) <> 'boolean'
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_notification_preferences';
    END IF;
  END IF;

  IF v_handle IS NOT NULL THEN
    IF public.is_reserved_handle(v_handle)
       AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_actor AND handle = v_handle) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'handle_taken';
    END IF;
    IF EXISTS (SELECT 1 FROM public.users WHERE handle = v_handle AND id <> v_actor) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'handle_taken';
    END IF;
  END IF;

  UPDATE public.users
  SET
    name = COALESCE(v_name, name),
    handle = COALESCE(v_handle, handle),
    notification_preferences = notification_preferences || COALESCE(p_notification_preferences, '{}'::jsonb),
    onboarded = true,
    updated_at = now()
  WHERE id = v_actor AND deleted_at IS NULL
  RETURNING * INTO v_user;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'account_deleted';
  END IF;

  RETURN jsonb_build_object(
    'id', v_user.id,
    'handle', v_user.handle,
    'name', v_user.name,
    'avatarUrl', v_user.avatar_url,
    'isBot', v_user.is_bot,
    'email', v_user.email,
    'onboarded', v_user.onboarded,
    'notificationPreferences', v_user.notification_preferences
  );
END;
$_$;


ALTER FUNCTION "public"."update_profile"("p_name" "text", "p_handle" "text", "p_notification_preferences" "jsonb") OWNER TO "postgres";

--
-- Name: FUNCTION "update_profile"("p_name" "text", "p_handle" "text", "p_notification_preferences" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."update_profile"("p_name" "text", "p_handle" "text", "p_notification_preferences" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_profile"("p_name" "text", "p_handle" "text", "p_notification_preferences" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."update_profile"("p_name" "text", "p_handle" "text", "p_notification_preferences" "jsonb") TO "authenticated";


--
-- Name: users set_users_updated_at; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER "set_users_updated_at" BEFORE UPDATE ON "public"."users" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

COMMIT;
