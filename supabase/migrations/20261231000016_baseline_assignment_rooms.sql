-- Initial schema of the end-to-end encrypted ledger: assignment rooms.

BEGIN;

SET LOCAL check_function_bodies = false;

SELECT pg_catalog.set_config('search_path', '', true);

--
-- Name: assignment_room_access; Type: TABLE; Schema: guest_credentials; Owner: postgres
--

CREATE TABLE "guest_credentials"."assignment_room_access" (
    "room_id" "uuid" NOT NULL,
    "join_digest" "bytea" NOT NULL,
    "join_expires_at" timestamp with time zone NOT NULL,
    "broadcast_topic" "text" NOT NULL,
    CONSTRAINT "assignment_room_access_broadcast_topic_check" CHECK (("broadcast_topic" ~ (('^assignment:'::"text" || ("room_id")::"text") || ':[A-Za-z0-9_-]{43}$'::"text"))),
    CONSTRAINT "assignment_room_access_join_digest_check" CHECK (("octet_length"("join_digest") = 32))
);


ALTER TABLE "guest_credentials"."assignment_room_access" OWNER TO "postgres";

--
-- Name: assignment_room_access assignment_room_access_broadcast_topic_key; Type: CONSTRAINT; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE ONLY "guest_credentials"."assignment_room_access"
    ADD CONSTRAINT "assignment_room_access_broadcast_topic_key" UNIQUE ("broadcast_topic");


--
-- Name: assignment_room_access assignment_room_access_pkey; Type: CONSTRAINT; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE ONLY "guest_credentials"."assignment_room_access"
    ADD CONSTRAINT "assignment_room_access_pkey" PRIMARY KEY ("room_id");


--
-- Name: assignment_room_access; Type: ROW SECURITY; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE "guest_credentials"."assignment_room_access" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "assignment_room_access"; Type: ACL; Schema: guest_credentials; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "guest_credentials"."assignment_room_access" TO "service_role";


--
-- Name: assignment_room_members; Type: TABLE; Schema: guest_credentials; Owner: postgres
--

CREATE TABLE "guest_credentials"."assignment_room_members" (
    "room_id" "uuid" NOT NULL,
    "participant_id" "uuid" NOT NULL,
    "token_digest" "bytea" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "revoked_at" timestamp with time zone,
    CONSTRAINT "assignment_room_members_token_digest_check" CHECK (("octet_length"("token_digest") = 32))
);


ALTER TABLE "guest_credentials"."assignment_room_members" OWNER TO "postgres";

--
-- Name: assignment_room_members assignment_room_members_pkey; Type: CONSTRAINT; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE ONLY "guest_credentials"."assignment_room_members"
    ADD CONSTRAINT "assignment_room_members_pkey" PRIMARY KEY ("room_id", "participant_id");


--
-- Name: assignment_room_members assignment_room_members_token_digest_key; Type: CONSTRAINT; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE ONLY "guest_credentials"."assignment_room_members"
    ADD CONSTRAINT "assignment_room_members_token_digest_key" UNIQUE ("token_digest");


--
-- Name: assignment_room_members_expiry_idx; Type: INDEX; Schema: guest_credentials; Owner: postgres
--

CREATE INDEX "assignment_room_members_expiry_idx" ON "guest_credentials"."assignment_room_members" USING "btree" ("expires_at") WHERE ("revoked_at" IS NULL);


--
-- Name: assignment_room_members; Type: ROW SECURITY; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE "guest_credentials"."assignment_room_members" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "assignment_room_members"; Type: ACL; Schema: guest_credentials; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "guest_credentials"."assignment_room_members" TO "service_role";


--
-- Name: assignment_room_claims; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."assignment_room_claims" (
    "room_id" "uuid" NOT NULL,
    "item_id" "uuid" NOT NULL,
    "participant_id" "uuid" NOT NULL,
    "ticks" bigint NOT NULL,
    CONSTRAINT "assignment_room_claims_ticks_check" CHECK ((("ticks" >= 1) AND ("ticks" <= '119999999880'::bigint)))
);


ALTER TABLE "public"."assignment_room_claims" OWNER TO "postgres";

--
-- Name: assignment_room_claims assignment_room_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_claims"
    ADD CONSTRAINT "assignment_room_claims_pkey" PRIMARY KEY ("room_id", "item_id", "participant_id");


--
-- Name: assignment_room_claims_participant_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "assignment_room_claims_participant_idx" ON "public"."assignment_room_claims" USING "btree" ("room_id", "participant_id");


--
-- Name: assignment_room_claims; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."assignment_room_claims" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "assignment_room_claims"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."assignment_room_claims" TO "service_role";


--
-- Name: assignment_room_items; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."assignment_room_items" (
    "room_id" "uuid" NOT NULL,
    "id" "uuid" NOT NULL,
    "ordinal" integer NOT NULL,
    "revision" bigint DEFAULT 1 NOT NULL,
    "quantity_milliunits" integer NOT NULL,
    "draft_ct" "bytea",
    CONSTRAINT "assignment_room_items_ordinal_check" CHECK ((("ordinal" >= 0) AND ("ordinal" < 100))),
    CONSTRAINT "assignment_room_items_quantity_milliunits_check" CHECK ((("quantity_milliunits" >= 1) AND ("quantity_milliunits" <= 999999999))),
    CONSTRAINT "assignment_room_items_revision_check" CHECK (("revision" >= 1))
);


ALTER TABLE "public"."assignment_room_items" OWNER TO "postgres";

--
-- Name: assignment_room_items assignment_room_items_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_items"
    ADD CONSTRAINT "assignment_room_items_pkey" PRIMARY KEY ("room_id", "id");


--
-- Name: assignment_room_items assignment_room_items_room_id_ordinal_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_items"
    ADD CONSTRAINT "assignment_room_items_room_id_ordinal_key" UNIQUE ("room_id", "ordinal");


--
-- Name: assignment_room_items; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."assignment_room_items" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "assignment_room_items"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."assignment_room_items" TO "service_role";


--
-- Name: assignment_room_participants; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."assignment_room_participants" (
    "room_id" "uuid" NOT NULL,
    "id" "uuid" NOT NULL,
    "ordinal" integer NOT NULL,
    "user_id" "uuid",
    "removed_at" timestamp with time zone,
    "ledger_guest_id" "uuid",
    "person_ct" "bytea",
    "identity_erased_at" timestamp with time zone,
    CONSTRAINT "assignment_room_participants_ordinal_check" CHECK (("ordinal" >= 0))
);


ALTER TABLE "public"."assignment_room_participants" OWNER TO "postgres";

--
-- Name: assignment_room_participants assignment_room_participants_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_participants"
    ADD CONSTRAINT "assignment_room_participants_pkey" PRIMARY KEY ("room_id", "id");


--
-- Name: assignment_room_participants assignment_room_participants_room_id_ordinal_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_participants"
    ADD CONSTRAINT "assignment_room_participants_room_id_ordinal_key" UNIQUE ("room_id", "ordinal");


--
-- Name: assignment_room_participants_active_user_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "assignment_room_participants_active_user_idx" ON "public"."assignment_room_participants" USING "btree" ("room_id", "user_id") WHERE (("user_id" IS NOT NULL) AND ("removed_at" IS NULL));


--
-- Name: assignment_room_participants_user_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "assignment_room_participants_user_idx" ON "public"."assignment_room_participants" USING "btree" ("user_id") WHERE (("user_id" IS NOT NULL) AND ("removed_at" IS NULL));


--
-- Name: assignment_room_participants; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."assignment_room_participants" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "assignment_room_participants"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."assignment_room_participants" TO "service_role";


--
-- Name: assignment_rooms; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."assignment_rooms" (
    "id" "uuid" NOT NULL,
    "host_user_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'open'::"text" NOT NULL,
    "revision" bigint DEFAULT 1 NOT NULL,
    "group_target" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "closed_at" timestamp with time zone,
    "ledger_expense_id" "uuid",
    "room_key_epoch" integer,
    "room_key_ct" "bytea",
    "room_owner_key_ct" "bytea",
    "guest_keyring_ct" "bytea",
    "guest_keyring_epoch" integer,
    "header_ct" "bytea",
    "summary_ct" "bytea",
    CONSTRAINT "assignment_rooms_closed_at_valid" CHECK (((("status" = 'open'::"text") AND ("closed_at" IS NULL)) OR ("status" = ANY (ARRAY['closed'::"text", 'finalized'::"text", 'cancelled'::"text"])))),
    CONSTRAINT "assignment_rooms_group_target_check" CHECK (("jsonb_typeof"("group_target") = 'object'::"text")),
    CONSTRAINT "assignment_rooms_guest_keyring_bounds" CHECK ((("guest_keyring_ct" IS NULL) OR (("octet_length"("guest_keyring_ct") >= 1) AND ("octet_length"("guest_keyring_ct") <= 65536)))),
    CONSTRAINT "assignment_rooms_guest_keyring_epoch_positive" CHECK ((("guest_keyring_epoch" IS NULL) OR ("guest_keyring_epoch" >= 1))),
    CONSTRAINT "assignment_rooms_guest_keyring_pair" CHECK ((("guest_keyring_ct" IS NULL) = ("guest_keyring_epoch" IS NULL))),
    CONSTRAINT "assignment_rooms_revision_check" CHECK (("revision" >= 1)),
    CONSTRAINT "assignment_rooms_room_key_bounds" CHECK ((("room_key_ct" IS NULL) OR (("octet_length"("room_key_ct") >= 1) AND ("octet_length"("room_key_ct") <= 256)))),
    CONSTRAINT "assignment_rooms_room_key_epoch_positive" CHECK ((("room_key_epoch" IS NULL) OR ("room_key_epoch" >= 1))),
    CONSTRAINT "assignment_rooms_room_key_pair" CHECK ((("room_key_ct" IS NULL) = ("room_key_epoch" IS NULL))),
    CONSTRAINT "assignment_rooms_room_owner_key_bounds" CHECK ((("room_owner_key_ct" IS NULL) OR (("octet_length"("room_owner_key_ct") >= 1) AND ("octet_length"("room_owner_key_ct") <= 256)))),
    CONSTRAINT "assignment_rooms_status_check" CHECK (("status" = ANY (ARRAY['open'::"text", 'closed'::"text", 'finalized'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."assignment_rooms" OWNER TO "postgres";

--
-- Name: assignment_rooms assignment_rooms_ledger_expense_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_rooms"
    ADD CONSTRAINT "assignment_rooms_ledger_expense_key" UNIQUE ("ledger_expense_id");


--
-- Name: assignment_rooms assignment_rooms_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_rooms"
    ADD CONSTRAINT "assignment_rooms_pkey" PRIMARY KEY ("id");


--
-- Name: assignment_rooms_host_created_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "assignment_rooms_host_created_idx" ON "public"."assignment_rooms" USING "btree" ("host_user_id", "created_at" DESC, "id" DESC);


--
-- Name: assignment_rooms_open_group_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "assignment_rooms_open_group_idx" ON "public"."assignment_rooms" USING "btree" (((("group_target" ->> 'groupId'::"text"))::"uuid"), "created_at" DESC, "id" DESC) WHERE (("status" = 'open'::"text") AND (("group_target" ->> 'kind'::"text") = 'existing'::"text"));


--
-- Name: assignment_rooms; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."assignment_rooms" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "assignment_rooms"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."assignment_rooms" TO "service_role";


--
-- Name: assignment_room_access assignment_room_access_room_id_fkey; Type: FK CONSTRAINT; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE ONLY "guest_credentials"."assignment_room_access"
    ADD CONSTRAINT "assignment_room_access_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "public"."assignment_rooms"("id") ON DELETE CASCADE;


--
-- Name: assignment_room_members assignment_room_members_room_id_participant_id_fkey; Type: FK CONSTRAINT; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE ONLY "guest_credentials"."assignment_room_members"
    ADD CONSTRAINT "assignment_room_members_room_id_participant_id_fkey" FOREIGN KEY ("room_id", "participant_id") REFERENCES "public"."assignment_room_participants"("room_id", "id") ON DELETE CASCADE;


--
-- Name: assignment_room_claims assignment_room_claims_room_id_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_claims"
    ADD CONSTRAINT "assignment_room_claims_room_id_item_id_fkey" FOREIGN KEY ("room_id", "item_id") REFERENCES "public"."assignment_room_items"("room_id", "id") ON DELETE CASCADE;


--
-- Name: assignment_room_claims assignment_room_claims_room_id_participant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_claims"
    ADD CONSTRAINT "assignment_room_claims_room_id_participant_id_fkey" FOREIGN KEY ("room_id", "participant_id") REFERENCES "public"."assignment_room_participants"("room_id", "id") ON DELETE CASCADE;


--
-- Name: assignment_room_items assignment_room_items_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_items"
    ADD CONSTRAINT "assignment_room_items_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "public"."assignment_rooms"("id") ON DELETE CASCADE;


--
-- Name: assignment_room_participants assignment_room_participants_ledger_guest_fk; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_participants"
    ADD CONSTRAINT "assignment_room_participants_ledger_guest_fk" FOREIGN KEY ("ledger_guest_id") REFERENCES "public"."ledger_guests"("id") ON DELETE SET NULL;


--
-- Name: assignment_room_participants assignment_room_participants_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_participants"
    ADD CONSTRAINT "assignment_room_participants_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "public"."assignment_rooms"("id") ON DELETE CASCADE;


--
-- Name: assignment_room_participants assignment_room_participants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_participants"
    ADD CONSTRAINT "assignment_room_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL;


--
-- Name: assignment_rooms assignment_rooms_host_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_rooms"
    ADD CONSTRAINT "assignment_rooms_host_user_id_fkey" FOREIGN KEY ("host_user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: assignment_rooms assignment_rooms_ledger_expense_fk; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_rooms"
    ADD CONSTRAINT "assignment_rooms_ledger_expense_fk" FOREIGN KEY ("ledger_expense_id") REFERENCES "public"."ledger_expenses"("id") ON DELETE CASCADE;


--
-- Name: announce_assignment_room("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."announce_assignment_room"("p_room_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_kind text;
  v_group_id uuid;
  v_host uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_event_id bigint;
BEGIN
  v_actor := public.current_user_id();

  SELECT group_target->>'kind', (group_target->>'groupId')::uuid, host_user_id
    INTO v_kind, v_group_id, v_host
  FROM public.assignment_rooms
  WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_kind IS DISTINCT FROM 'existing' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;
  IF v_host <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;

  PERFORM public.lock_group(v_group_id);

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  PERFORM public.assert_member(v_group_id, v_actor);

  -- Announcing is idempotent: a retry returns the event already emitted for
  -- this room instead of spamming the feed with a second "room opened".
  SELECT id INTO v_event_id
  FROM public.group_events
  WHERE group_id = v_group_id
    AND kind = 'assignment_room_opened'
    AND payload->>'roomId' = p_room_id::text;
  IF FOUND THEN
    RETURN jsonb_build_object('eventId', v_event_id);
  END IF;

  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;
  IF v_room.status <> 'open' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;

  v_event_id := public.emit_ledger_event(
    v_group_id,
    'assignment_room_opened',
    v_actor,
    p_payload => public.sealed_room_opened_payload(p_room_id)
  );
  PERFORM public.broadcast_group(
    v_group_id,
    (SELECT ledger_version FROM public.groups WHERE id = v_group_id),
    v_event_id
  );
  RETURN jsonb_build_object('eventId', v_event_id);
END;
$$;


ALTER FUNCTION "public"."announce_assignment_room"("p_room_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "announce_assignment_room"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."announce_assignment_room"("p_room_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."announce_assignment_room"("p_room_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."announce_assignment_room"("p_room_id" "uuid") TO "authenticated";


--
-- Name: append_room_expense_version("uuid", "jsonb", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."append_room_expense_version"("p_room_id" "uuid", "p_version" "jsonb", "p_room_bill_ct" "bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_l record;
  v_ack jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.assignment_rooms WHERE id = p_room_id AND host_user_id = v_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assignment-room-finalize:' || p_room_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.assignment_rooms WHERE id = p_room_id AND host_user_id = v_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  SELECT * INTO v_l FROM public.room_ledger_version_fields(p_version, ARRAY['p_expected_version_no']);
  v_ack := public.append_ledger_expense_version(
    v_l.group_id, v_l.expense_id, v_l.version_no, v_l.epoch, v_l.author_generation, v_l.schema_version,
    v_l.lifecycle, v_l.participant_user_ids, v_l.money_ct, v_l.content_ct, v_l.prev_hash, v_l.signature,
    v_l.version_hash, v_l.guest_ids, NULL, v_l.expected_version_no, NULL, p_room_id, p_room_bill_ct);
  IF v_ack->>'eventId' IS NOT NULL THEN
    UPDATE public.assignment_rooms SET revision = revision + 1 WHERE id = p_room_id;
    PERFORM public.broadcast_assignment_room(p_room_id);
  END IF;
  RETURN v_ack;
END;
$$;


ALTER FUNCTION "public"."append_room_expense_version"("p_room_id" "uuid", "p_version" "jsonb", "p_room_bill_ct" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "append_room_expense_version"("p_room_id" "uuid", "p_version" "jsonb", "p_room_bill_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_room_expense_version"("p_room_id" "uuid", "p_version" "jsonb", "p_room_bill_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_room_expense_version"("p_room_id" "uuid", "p_version" "jsonb", "p_room_bill_ct" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."append_room_expense_version"("p_room_id" "uuid", "p_version" "jsonb", "p_room_bill_ct" "bytea") TO "authenticated";


--
-- Name: assignment_room_summary_json("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."assignment_room_summary_json"("p_room_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT public.sealed_assignment_room_summary(p_room_id);
$$;


ALTER FUNCTION "public"."assignment_room_summary_json"("p_room_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "assignment_room_summary_json"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assignment_room_summary_json"("p_room_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assignment_room_summary_json"("p_room_id" "uuid") TO "service_role";


--
-- Name: assignment_room_topic_allowed("text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."assignment_room_topic_allowed"("p_topic" "text") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
  SELECT CASE
    WHEN p_topic IS NULL OR p_topic !~
      '^assignment:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[A-Za-z0-9_-]{43}$'
      THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.assignment_rooms r
      JOIN guest_credentials.assignment_room_access a ON a.room_id = r.id
      WHERE r.id::text = substring(
        p_topic FROM '^assignment:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):'
      )
        AND a.broadcast_topic = p_topic
        AND r.status <> 'cancelled'
    )
  END
$_$;


ALTER FUNCTION "public"."assignment_room_topic_allowed"("p_topic" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "assignment_room_topic_allowed"("p_topic" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assignment_room_topic_allowed"("p_topic" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assignment_room_topic_allowed"("p_topic" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."assignment_room_topic_allowed"("p_topic" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."assignment_room_topic_allowed"("p_topic" "text") TO "authenticated";


--
-- Name: assignment_room_view("uuid", "uuid", boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."assignment_room_view"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $$
  SELECT public.sealed_assignment_room_snapshot(p_room_id, p_self_participant_id, p_host);
$$;


ALTER FUNCTION "public"."assignment_room_view"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean) OWNER TO "postgres";

--
-- Name: FUNCTION "assignment_room_view"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assignment_room_view"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assignment_room_view"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean) TO "service_role";


--
-- Name: broadcast_assignment_room("uuid", "text", "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."broadcast_assignment_room"("p_room_id" "uuid", "p_event" "text" DEFAULT 'assignment'::"text", "p_topic" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $$
DECLARE
  v_revision bigint;
  v_host uuid;
  v_topic text;
  v_current_topic text;
  v_summary jsonb;
  v_rec record;
BEGIN
  SELECT r.revision, r.host_user_id, a.broadcast_topic
  INTO v_revision, v_host, v_current_topic
  FROM public.assignment_rooms r
  JOIN guest_credentials.assignment_room_access a ON a.room_id = r.id
  WHERE r.id = p_room_id;

  IF NOT FOUND OR v_current_topic IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;

  v_topic := COALESCE(p_topic, v_current_topic);
  PERFORM realtime.send(
    jsonb_build_object('revision', v_revision),
    CASE WHEN p_event = 'access_changed' THEN 'access_changed' ELSE 'assignment' END,
    v_topic,
    true
  );

  IF p_event = 'access_changed' AND v_topic <> v_current_topic THEN
    PERFORM realtime.send(
      jsonb_build_object('revision', v_revision),
      'assignment',
      v_current_topic,
      true
    );
  END IF;

  v_summary := public.assignment_room_summary_json(p_room_id);
  IF v_summary->>'groupId' IS NOT NULL THEN
    FOR v_rec IN
      SELECT gm.user_id
      FROM public.group_members gm
      WHERE gm.group_id = (v_summary->>'groupId')::uuid
        AND gm.status = 'accepted'
        AND NOT (
          EXISTS (
            SELECT 1 FROM public.user_blocks b
            WHERE (b.blocker_id = gm.user_id AND b.blocked_id = v_host)
               OR (b.blocker_id = v_host AND b.blocked_id = gm.user_id)
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.assignment_room_participants p
            WHERE p.room_id = p_room_id
              AND p.user_id = gm.user_id
              AND p.removed_at IS NULL
          )
        )
      FOR SHARE OF gm
    LOOP
      PERFORM realtime.send(
        jsonb_build_object('room', v_summary),
        'assignment_room',
        'user:' || v_rec.user_id::text,
        true
      );
    END LOOP;
  END IF;
END;
$$;


ALTER FUNCTION "public"."broadcast_assignment_room"("p_room_id" "uuid", "p_event" "text", "p_topic" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "broadcast_assignment_room"("p_room_id" "uuid", "p_event" "text", "p_topic" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."broadcast_assignment_room"("p_room_id" "uuid", "p_event" "text", "p_topic" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."broadcast_assignment_room"("p_room_id" "uuid", "p_event" "text", "p_topic" "text") TO "service_role";


--
-- Name: cancel_assignment_room("uuid", bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."cancel_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_host_participant_id uuid;
  v_old_topic text;
BEGIN
  v_actor := public.current_user_id();
  IF p_room_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND OR v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;

  SELECT id INTO v_host_participant_id
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND user_id = v_actor AND removed_at IS NULL;
  IF v_room.status = 'cancelled' THEN
    RETURN public.assignment_room_view(p_room_id, v_host_participant_id, true);
  END IF;
  IF v_room.status <> 'open' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;
  IF v_room.revision <> p_expected_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  SELECT broadcast_topic INTO v_old_topic
  FROM guest_credentials.assignment_room_access
  WHERE room_id = p_room_id
  FOR UPDATE;
  UPDATE guest_credentials.assignment_room_access
  SET join_expires_at = clock_timestamp()
  WHERE room_id = p_room_id;
  UPDATE guest_credentials.assignment_room_members
  SET revoked_at = COALESCE(revoked_at, clock_timestamp())
  WHERE room_id = p_room_id;
  UPDATE public.assignment_rooms
  SET status = 'cancelled',
      closed_at = clock_timestamp(),
      revision = revision + 1
  WHERE id = p_room_id;

  PERFORM public.broadcast_assignment_room(p_room_id, 'status', v_old_topic);
  RETURN public.assignment_room_view(p_room_id, v_host_participant_id, true);
END;
$$;


ALTER FUNCTION "public"."cancel_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) OWNER TO "postgres";

--
-- Name: FUNCTION "cancel_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."cancel_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) TO "service_role";
GRANT ALL ON FUNCTION "public"."cancel_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) TO "authenticated";


--
-- Name: close_assignment_room("uuid", bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."close_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_host_participant_id uuid;
BEGIN
  v_actor := public.current_user_id();
  IF p_room_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND OR v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  SELECT id INTO v_host_participant_id
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id
    AND user_id = v_actor
    AND removed_at IS NULL
  FOR UPDATE;

  IF v_room.status = 'closed' THEN
    RETURN public.assignment_room_view(
      p_room_id,
      v_host_participant_id,
      true
    );
  END IF;
  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;
  IF v_room.status <> 'open' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;
  IF v_room.revision <> p_expected_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.assignment_room_items i
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(c.ticks), 0) AS claimed_ticks
      FROM public.assignment_room_claims c
      JOIN public.assignment_room_participants p
        ON p.room_id = c.room_id AND p.id = c.participant_id
      WHERE c.room_id = i.room_id
        AND c.item_id = i.id
        AND p.removed_at IS NULL
    ) claims ON true
    WHERE i.room_id = p_room_id
      AND claims.claimed_ticks <> i.quantity_milliunits::bigint * 120
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_incomplete';
  END IF;

  PERFORM 1
  FROM guest_credentials.assignment_room_access
  WHERE room_id = p_room_id
  FOR UPDATE;
  UPDATE guest_credentials.assignment_room_access
  SET join_expires_at = clock_timestamp()
  WHERE room_id = p_room_id;
  UPDATE public.assignment_rooms
  SET status = 'closed',
      closed_at = clock_timestamp(),
      revision = revision + 1
  WHERE id = p_room_id;

  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN public.assignment_room_view(
    p_room_id,
    v_host_participant_id,
    true
  );
END;
$$;


ALTER FUNCTION "public"."close_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) OWNER TO "postgres";

--
-- Name: FUNCTION "close_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."close_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."close_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) TO "service_role";
GRANT ALL ON FUNCTION "public"."close_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) TO "authenticated";


--
-- Name: create_assignment_room("uuid", "jsonb", "bytea", "bytea", "jsonb", "jsonb", "text", "bytea", "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."create_assignment_room"("p_room_id" "uuid", "p_group_target" "jsonb", "p_header_ct" "bytea", "p_summary_ct" "bytea", "p_items" "jsonb", "p_participants" "jsonb", "p_join_token" "text", "p_room_owner_key_ct" "bytea", "p_group_room_key" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := public.current_user_id();
  v_uuid_pattern CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  v_hex_pattern CONSTANT text := '^\\x([0-9a-f]{2})+$';
  v_group_id uuid;
  v_group_kind public.group_kind;
  v_current_epoch integer;
  v_rotation_required boolean;
  v_dm_user_a uuid;
  v_dm_user_b uuid;
  v_dm_peer uuid;
  v_group_epoch integer;
  v_group_ct bytea;
  v_join_digest bytea;
  v_existing public.assignment_rooms%ROWTYPE;
  v_replay boolean;
  v_entry jsonb;
  v_ct_text text;
  v_id uuid;
  v_user_id uuid;
  v_ordinal integer;
  v_item_ids uuid[] := ARRAY[]::uuid[];
  v_quantities integer[] := ARRAY[]::integer[];
  v_item_cts bytea[] := ARRAY[]::bytea[];
  v_slot_ids uuid[] := ARRAY[]::uuid[];
  v_slot_users uuid[] := ARRAY[]::uuid[];
  v_person_cts bytea[] := ARRAY[]::bytea[];
BEGIN
  IF p_room_id IS NULL OR p_room_id::text !~ v_uuid_pattern
     OR p_join_token IS NULL OR p_join_token !~ '^armj1_[A-Za-z0-9_-]{43}$'
     OR p_header_ct IS NULL OR pg_catalog.octet_length(p_header_ct) NOT BETWEEN 29 AND 2048
     OR p_summary_ct IS NULL OR pg_catalog.octet_length(p_summary_ct) NOT BETWEEN 29 AND 2048
     OR p_room_owner_key_ct IS NULL OR pg_catalog.octet_length(p_room_owner_key_ct) NOT BETWEEN 1 AND 256
     OR pg_catalog.jsonb_typeof(p_group_target) IS DISTINCT FROM 'object'
     OR pg_catalog.jsonb_typeof(p_items) IS DISTINCT FROM 'array'
     OR pg_catalog.jsonb_typeof(p_participants) IS DISTINCT FROM 'array'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_group_target = '{"kind":"new"}'::jsonb THEN
    IF COALESCE(pg_catalog.jsonb_typeof(p_group_room_key), 'null') <> 'null' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  ELSE
    IF p_group_target->>'kind' IS DISTINCT FROM 'existing'
       OR pg_catalog.jsonb_typeof(p_group_target->'groupId') IS DISTINCT FROM 'string'
       OR (p_group_target->>'groupId') !~ v_uuid_pattern
       OR (p_group_target - ARRAY['kind', 'groupId']) <> '{}'::jsonb
       OR pg_catalog.jsonb_typeof(p_group_room_key) IS DISTINCT FROM 'object'
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    v_ct_text := p_group_room_key->>'ct';
    IF pg_catalog.jsonb_typeof(p_group_room_key->'epoch') IS DISTINCT FROM 'number'
       OR (p_group_room_key->>'epoch') !~ '^[1-9][0-9]{0,8}$'
       OR pg_catalog.jsonb_typeof(p_group_room_key->'ct') IS DISTINCT FROM 'string'
       OR pg_catalog.length(v_ct_text) NOT BETWEEN 4 AND 514
       OR v_ct_text !~ v_hex_pattern
       OR (p_group_room_key - ARRAY['epoch', 'ct']) <> '{}'::jsonb
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    v_group_id := (p_group_target->>'groupId')::uuid;
    v_group_epoch := (p_group_room_key->>'epoch')::integer;
    v_group_ct := pg_catalog.decode(pg_catalog.substr(v_ct_text, 3), 'hex');
  END IF;

  IF pg_catalog.jsonb_array_length(p_items) NOT BETWEEN 1 AND 100
     OR pg_catalog.jsonb_array_length(p_participants) NOT BETWEEN 1 AND 50
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  FOR v_ordinal IN 0..pg_catalog.jsonb_array_length(p_items) - 1 LOOP
    v_entry := p_items->v_ordinal;
    IF pg_catalog.jsonb_typeof(v_entry) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_ct_text := v_entry->>'ct';
    IF pg_catalog.jsonb_typeof(v_entry->'id') IS DISTINCT FROM 'string'
       OR (v_entry->>'id') !~ v_uuid_pattern
       OR pg_catalog.jsonb_typeof(v_entry->'ordinal') IS DISTINCT FROM 'number'
       OR v_entry->>'ordinal' IS DISTINCT FROM v_ordinal::text
       OR pg_catalog.jsonb_typeof(v_entry->'quantityMilliunits') IS DISTINCT FROM 'number'
       OR (v_entry->>'quantityMilliunits') !~ '^[1-9][0-9]{0,8}$'
       OR pg_catalog.jsonb_typeof(v_entry->'ct') IS DISTINCT FROM 'string'
       OR pg_catalog.length(v_ct_text) NOT BETWEEN 60 AND 4098
       OR v_ct_text !~ v_hex_pattern
       OR (v_entry - ARRAY['id', 'ordinal', 'quantityMilliunits', 'ct']) <> '{}'::jsonb
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_id := (v_entry->>'id')::uuid;
    IF v_id = ANY(v_item_ids) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_item_ids[v_ordinal + 1] := v_id;
    v_quantities[v_ordinal + 1] := (v_entry->>'quantityMilliunits')::integer;
    v_item_cts[v_ordinal + 1] := pg_catalog.decode(pg_catalog.substr(v_ct_text, 3), 'hex');
  END LOOP;

  FOR v_ordinal IN 0..pg_catalog.jsonb_array_length(p_participants) - 1 LOOP
    v_entry := p_participants->v_ordinal;
    IF pg_catalog.jsonb_typeof(v_entry) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_ct_text := v_entry->>'ct';
    IF pg_catalog.jsonb_typeof(v_entry->'id') IS DISTINCT FROM 'string'
       OR (v_entry->>'id') !~ v_uuid_pattern
       OR NOT (v_entry ? 'userId')
       OR pg_catalog.jsonb_typeof(v_entry->'userId') NOT IN ('string', 'null')
       OR (v_entry->>'userId') !~ v_uuid_pattern
       OR pg_catalog.jsonb_typeof(v_entry->'ct') IS DISTINCT FROM 'string'
       OR pg_catalog.length(v_ct_text) NOT BETWEEN 60 AND 4098
       OR v_ct_text !~ v_hex_pattern
       OR (v_entry - ARRAY['id', 'userId', 'ct']) <> '{}'::jsonb
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_id := (v_entry->>'id')::uuid;
    v_user_id := (v_entry->>'userId')::uuid;
    IF v_id = ANY(v_slot_ids)
       OR (v_ordinal = 0 AND v_user_id IS DISTINCT FROM v_actor)
       OR (v_user_id IS NOT NULL AND v_user_id = ANY(v_slot_users))
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_slot_ids[v_ordinal + 1] := v_id;
    v_slot_users[v_ordinal + 1] := v_user_id;
    v_person_cts[v_ordinal + 1] := pg_catalog.decode(pg_catalog.substr(v_ct_text, 3), 'hex');
  END LOOP;

  IF v_group_id IS NOT NULL THEN
    SELECT g.kind, g.current_epoch, g.rotation_required_at IS NOT NULL, g.dm_user_a, g.dm_user_b
      INTO v_group_kind, v_current_epoch, v_rotation_required, v_dm_user_a, v_dm_user_b
      FROM public.groups g WHERE g.id = v_group_id FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_not_found';
    END IF;
    PERFORM public.assert_member(v_group_id, v_actor);
    IF v_rotation_required THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
    END IF;
    IF v_current_epoch IS DISTINCT FROM v_group_epoch THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
    END IF;
    IF v_group_kind = 'dm' THEN
      IF v_actor IS DISTINCT FROM v_dm_user_a AND v_actor IS DISTINCT FROM v_dm_user_b THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_room_pair_only';
      END IF;
      IF pg_catalog.cardinality(v_slot_ids) <> 1 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      PERFORM public.assert_dm_open(v_group_id);
      v_dm_peer := CASE WHEN v_actor = v_dm_user_a THEN v_dm_user_b ELSE v_dm_user_a END;
    END IF;
  END IF;

  v_join_digest := extensions.digest(pg_catalog.convert_to(p_join_token, 'UTF8'), 'sha256');
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_room_id::text, 110001));
  SELECT * INTO v_existing FROM public.assignment_rooms WHERE id = p_room_id FOR UPDATE;
  v_replay := FOUND;
  IF v_replay AND (
       v_existing.host_user_id IS DISTINCT FROM v_actor
       OR v_existing.group_target IS DISTINCT FROM p_group_target
       OR v_existing.header_ct IS DISTINCT FROM p_header_ct
       OR v_existing.summary_ct IS DISTINCT FROM p_summary_ct
       OR v_existing.room_owner_key_ct IS DISTINCT FROM p_room_owner_key_ct
       OR v_existing.room_key_ct IS DISTINCT FROM v_group_ct
       OR v_existing.room_key_epoch IS DISTINCT FROM v_group_epoch
       OR NOT EXISTS (
         SELECT 1 FROM guest_credentials.assignment_room_access a
         WHERE a.room_id = p_room_id AND a.join_digest = v_join_digest
       )
     ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_dm_peer IS NOT NULL THEN
    PERFORM public.assert_user_contact_allowed(v_actor, v_dm_peer);
  END IF;
  FOREACH v_user_id IN ARRAY v_slot_users LOOP
    CONTINUE WHEN v_user_id IS NULL;
    IF v_user_id <> v_actor THEN
      PERFORM public.assert_user_contact_allowed(v_actor, v_user_id);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.users u WHERE u.id = v_user_id AND u.onboarded AND u.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
    END IF;
  END LOOP;

  IF v_replay THEN
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.generate_subscripts(v_item_ids, 1) AS requested(pos)
      FULL JOIN (
        SELECT i.id, i.ordinal, i.quantity_milliunits, i.draft_ct
        FROM public.assignment_room_items i WHERE i.room_id = p_room_id
      ) AS stored ON stored.ordinal = requested.pos - 1
      WHERE (stored.id, stored.quantity_milliunits, stored.draft_ct)
        IS DISTINCT FROM (v_item_ids[requested.pos], v_quantities[requested.pos], v_item_cts[requested.pos])
    ) OR EXISTS (
      SELECT 1
      FROM pg_catalog.generate_subscripts(v_slot_ids, 1) AS requested(pos)
      FULL JOIN (
        SELECT p.id, p.ordinal, p.user_id, p.person_ct, p.removed_at
        FROM public.assignment_room_participants p WHERE p.room_id = p_room_id
      ) AS stored ON stored.ordinal = requested.pos - 1
      WHERE (stored.id, stored.user_id, stored.person_ct)
        IS DISTINCT FROM (v_slot_ids[requested.pos], v_slot_users[requested.pos], v_person_cts[requested.pos])
        OR (stored.ordinal = 0 AND stored.removed_at IS NOT NULL)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_existing.status = 'cancelled' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
    END IF;
  ELSE
    INSERT INTO public.assignment_rooms (
      id, host_user_id, group_target, header_ct, summary_ct, room_owner_key_ct, room_key_epoch, room_key_ct
    ) VALUES (
      p_room_id, v_actor, p_group_target, p_header_ct, p_summary_ct, p_room_owner_key_ct, v_group_epoch, v_group_ct
    );
    INSERT INTO public.assignment_room_items (room_id, id, ordinal, quantity_milliunits, draft_ct)
    SELECT p_room_id, v_item_ids[pos], pos - 1, v_quantities[pos], v_item_cts[pos]
    FROM pg_catalog.generate_subscripts(v_item_ids, 1) AS requested(pos);

    INSERT INTO public.assignment_room_participants (room_id, id, ordinal, user_id, person_ct)
    SELECT p_room_id, v_slot_ids[pos], pos - 1, v_slot_users[pos], v_person_cts[pos]
    FROM pg_catalog.generate_subscripts(v_slot_ids, 1) AS requested(pos);

    INSERT INTO guest_credentials.assignment_room_access (room_id, join_digest, join_expires_at, broadcast_topic)
    VALUES (
      p_room_id, v_join_digest, pg_catalog.now() + interval '7 days',
      'assignment:' || p_room_id::text || ':' || pg_catalog.rtrim(pg_catalog.translate(
        pg_catalog.encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'
      ), '=')
    );
  END IF;

  RETURN public.sealed_assignment_room_snapshot(p_room_id, v_slot_ids[1], true);
END;
$_$;


ALTER FUNCTION "public"."create_assignment_room"("p_room_id" "uuid", "p_group_target" "jsonb", "p_header_ct" "bytea", "p_summary_ct" "bytea", "p_items" "jsonb", "p_participants" "jsonb", "p_join_token" "text", "p_room_owner_key_ct" "bytea", "p_group_room_key" "jsonb") OWNER TO "postgres";

--
-- Name: FUNCTION "create_assignment_room"("p_room_id" "uuid", "p_group_target" "jsonb", "p_header_ct" "bytea", "p_summary_ct" "bytea", "p_items" "jsonb", "p_participants" "jsonb", "p_join_token" "text", "p_room_owner_key_ct" "bytea", "p_group_room_key" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."create_assignment_room"("p_room_id" "uuid", "p_group_target" "jsonb", "p_header_ct" "bytea", "p_summary_ct" "bytea", "p_items" "jsonb", "p_participants" "jsonb", "p_join_token" "text", "p_room_owner_key_ct" "bytea", "p_group_room_key" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_assignment_room"("p_room_id" "uuid", "p_group_target" "jsonb", "p_header_ct" "bytea", "p_summary_ct" "bytea", "p_items" "jsonb", "p_participants" "jsonb", "p_join_token" "text", "p_room_owner_key_ct" "bytea", "p_group_room_key" "jsonb") TO "authenticated";


--
-- Name: enforce_assignment_room_immutability(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."enforce_assignment_room_immutability"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_old jsonb := to_jsonb(OLD);
  v_new jsonb := to_jsonb(NEW);
  v_identity_erasure boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'assignment_room_participants' THEN
    v_identity_erasure := COALESCE(
      v_new->'identity_erased_at' IS DISTINCT FROM 'null'::jsonb
        AND v_new->'person_ct' = 'null'::jsonb, false)
      AND v_new->'user_id' IS NOT DISTINCT FROM v_old->'user_id'
      AND EXISTS (
        SELECT 1 FROM public.users
        WHERE id = (v_old->>'user_id')::uuid AND deleted_at IS NOT NULL
      );
  END IF;

  IF TG_TABLE_NAME = 'assignment_rooms' AND (
    v_new->'id' IS DISTINCT FROM v_old->'id'
    OR v_new->'host_user_id' IS DISTINCT FROM v_old->'host_user_id'
    OR v_new->'group_target' IS DISTINCT FROM v_old->'group_target'
    OR v_new->'header_ct' IS DISTINCT FROM v_old->'header_ct'
    OR v_new->'summary_ct' IS DISTINCT FROM v_old->'summary_ct'
    OR v_new->'created_at' IS DISTINCT FROM v_old->'created_at'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'assignment_room_identity_immutable';
  ELSIF TG_TABLE_NAME = 'assignment_room_items' AND (
    v_new->'id' IS DISTINCT FROM v_old->'id'
    OR v_new->'room_id' IS DISTINCT FROM v_old->'room_id'
    OR v_new->'draft_ct' IS DISTINCT FROM v_old->'draft_ct'
    OR v_new->'ordinal' IS DISTINCT FROM v_old->'ordinal'
    OR v_new->'quantity_milliunits' IS DISTINCT FROM v_old->'quantity_milliunits'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'assignment_room_item_identity_immutable';
  ELSIF TG_TABLE_NAME = 'assignment_room_participants' AND (
    v_new->'room_id' IS DISTINCT FROM v_old->'room_id'
    OR v_new->'id' IS DISTINCT FROM v_old->'id'
    OR v_new->'ordinal' IS DISTINCT FROM v_old->'ordinal'
    OR (NOT v_identity_erasure AND (
      v_new->'person_ct' IS DISTINCT FROM v_old->'person_ct'
      OR v_new->'identity_erased_at' IS DISTINCT FROM v_old->'identity_erased_at'
    ))
    OR (pg_trigger_depth() = 1 AND v_new->'user_id' IS DISTINCT FROM v_old->'user_id')
    OR ((v_old->>'ordinal')::integer = 0
      AND v_new->'removed_at' IS DISTINCT FROM 'null'::jsonb
      AND NOT v_identity_erasure)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'assignment_room_participant_identity_immutable';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."enforce_assignment_room_immutability"() OWNER TO "postgres";

--
-- Name: FUNCTION "enforce_assignment_room_immutability"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."enforce_assignment_room_immutability"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enforce_assignment_room_immutability"() TO "service_role";


--
-- Name: enter_group_assignment_room("uuid", "text", "uuid", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."enter_group_assignment_room"("p_room_id" "uuid", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_member guest_credentials.assignment_room_members%ROWTYPE;
  v_member_digest bytea;
  v_kind text;
  v_group_id uuid;
  v_active_count integer;
  v_next_ordinal integer;
BEGIN
  IF p_room_id IS NULL
     OR p_member_token IS NULL
     OR p_member_token !~ '^armm1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  IF p_participant_id IS NULL
     OR p_person_ct IS NULL
     OR pg_catalog.octet_length(p_person_ct) NOT BETWEEN 29 AND 2048
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_actor := public.current_user_id();
  v_member_digest := extensions.digest(convert_to(p_member_token, 'UTF8'), 'sha256');

  SELECT group_target->>'kind', (group_target->>'groupId')::uuid
    INTO v_kind, v_group_id
  FROM public.assignment_rooms
  WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_kind IS DISTINCT FROM 'existing' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = v_group_id FOR SHARE;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT public.is_member(v_group_id, v_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  SELECT m.* INTO v_member
  FROM guest_credentials.assignment_room_members m
  JOIN public.assignment_room_participants p
    ON p.room_id = m.room_id AND p.id = m.participant_id
  WHERE m.room_id = p_room_id
    AND m.token_digest = v_member_digest
    AND p.user_id = v_actor
  FOR UPDATE OF m, p;
  IF FOUND THEN
    SELECT * INTO v_participant
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id AND id = v_member.participant_id
    FOR UPDATE;
    IF v_room.status = 'cancelled'
       OR v_member.revoked_at IS NOT NULL
       OR v_member.expires_at <= clock_timestamp()
       OR v_participant.removed_at IS NOT NULL
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;
    RETURN public.sealed_assignment_room_snapshot(p_room_id, v_participant.id, v_actor = v_room.host_user_id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM guest_credentials.assignment_room_members
    WHERE token_digest = v_member_digest
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT * INTO v_participant
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND user_id = v_actor AND removed_at IS NULL
  FOR UPDATE;
  IF FOUND THEN
    IF v_room.status = 'cancelled' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
    END IF;
    SELECT * INTO v_member
    FROM guest_credentials.assignment_room_members
    WHERE room_id = p_room_id AND participant_id = v_participant.id
    FOR UPDATE;
    IF FOUND AND v_member.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;

    INSERT INTO guest_credentials.assignment_room_members (
      room_id, participant_id, token_digest, expires_at, revoked_at
    ) VALUES (
      p_room_id, v_participant.id, v_member_digest,
      clock_timestamp() + interval '30 days', NULL
    )
    ON CONFLICT (room_id, participant_id) DO UPDATE
    SET token_digest = EXCLUDED.token_digest,
        expires_at = EXCLUDED.expires_at,
        revoked_at = NULL;

    RETURN public.sealed_assignment_room_snapshot(p_room_id, v_participant.id, v_actor = v_room.host_user_id);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;
  IF v_room.status <> 'open' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, v_room.host_user_id);

  SELECT (count(*) FILTER (WHERE removed_at IS NULL))::integer,
         COALESCE(max(ordinal), -1) + 1
  INTO v_active_count, v_next_ordinal
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id;
  IF v_active_count >= 50 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'too_many_participants';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.assignment_room_participants
    WHERE room_id = p_room_id AND id = p_participant_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  INSERT INTO public.assignment_room_participants (
    room_id, id, ordinal, user_id, person_ct
  ) VALUES (
    p_room_id, p_participant_id, v_next_ordinal, v_actor, p_person_ct
  ) RETURNING * INTO v_participant;

  INSERT INTO guest_credentials.assignment_room_members (
    room_id, participant_id, token_digest, expires_at
  ) VALUES (
    p_room_id, v_participant.id, v_member_digest,
    clock_timestamp() + interval '30 days'
  );

  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;
  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN public.sealed_assignment_room_snapshot(p_room_id, v_participant.id, false);
END;
$_$;


ALTER FUNCTION "public"."enter_group_assignment_room"("p_room_id" "uuid", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "enter_group_assignment_room"("p_room_id" "uuid", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."enter_group_assignment_room"("p_room_id" "uuid", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enter_group_assignment_room"("p_room_id" "uuid", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") TO "authenticated";


--
-- Name: erase_room_participant_identity("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."erase_room_participant_identity"("p_user_id" "uuid") RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  UPDATE public.assignment_room_participants
  SET person_ct = NULL,
      identity_erased_at = COALESCE(identity_erased_at, pg_catalog.now()),
      removed_at = COALESCE(removed_at, pg_catalog.now())
  WHERE user_id = p_user_id;
$$;


ALTER FUNCTION "public"."erase_room_participant_identity"("p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "erase_room_participant_identity"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."erase_room_participant_identity"("p_user_id" "uuid") FROM PUBLIC;


--
-- Name: finalize_assignment_room("uuid", bigint, "jsonb", "jsonb", "jsonb", "jsonb", "jsonb", "bytea", "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea" DEFAULT NULL::"bytea", "p_new_group_room_key" "jsonb" DEFAULT NULL::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := public.current_user_id();
  v_l record;
  v_keyring record;
  v_room public.assignment_rooms%ROWTYPE;
  v_status public.expense_status;
  v_group_id uuid;
  v_bindings jsonb;
  v_guest_epoch integer;
  v_guest_ct bytea;
  v_room_key_epoch integer;
  v_room_key_ct bytea;
  v_user_id uuid;
  v_ack jsonb;
BEGIN
  SELECT * INTO v_l FROM public.room_ledger_version_fields(p_ledger, ARRAY['p_client_id', 'p_room_bill_ct']);
  IF p_expected_revision IS NULL
     OR v_l.version_no IS DISTINCT FROM 1
     OR v_l.expense_id IS DISTINCT FROM p_room_id
     OR v_l.client_id IS DISTINCT FROM p_room_id
     OR jsonb_typeof(p_bindings) IS DISTINCT FROM 'array'
     OR jsonb_typeof(COALESCE(p_invitee_wraps, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.assignment_rooms WHERE id = p_room_id AND host_user_id = v_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('assignment-room-finalize:' || p_room_id::text, 0));
  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id;

  IF v_room.ledger_expense_id IS NOT NULL THEN
    SELECT e.status, jsonb_build_object(
             'expenseId', e.id, 'groupId', e.group_id, 'versionNo', 1, 'ledgerVersion', v.seq, 'eventId', NULL)
      INTO v_status, v_ack
    FROM public.ledger_expenses e
    JOIN public.ledger_expense_versions v ON v.expense_id = e.id AND v.version_no = 1
    WHERE e.id = v_room.ledger_expense_id;
    IF v_status = 'deleted' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'expense_deleted';
    END IF;
    RETURN jsonb_build_object(
      'room', public.sealed_assignment_room_snapshot(
        p_room_id,
        (SELECT p.id FROM public.assignment_room_participants p WHERE p.room_id = p_room_id AND p.ordinal = 0),
        true
      ),
      'ack', v_ack
    );
  END IF;

  IF v_room.group_target->>'kind' = 'existing' THEN
    v_group_id := (v_room.group_target->>'groupId')::uuid;
    IF COALESCE(jsonb_typeof(p_group_keyring), 'null') <> 'null'
       OR p_new_group_profile_ct IS NOT NULL
       OR COALESCE(jsonb_typeof(p_new_group_room_key), 'null') <> 'null'
       OR v_l.group_id IS DISTINCT FROM v_group_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    PERFORM public.lock_group(v_group_id);
    PERFORM public.assert_member(v_group_id, v_actor);
  ELSE
    IF NOT COALESCE(p_group_keyring ?& ARRAY['groupId', 'wraps', 'creatorGeneration', 'commitment', 'signature'], false)
       OR (SELECT count(*) FROM jsonb_object_keys(p_group_keyring)) <> 5 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    SELECT * INTO v_keyring FROM jsonb_to_record(p_group_keyring) AS k(
      "groupId" uuid, wraps jsonb, "creatorGeneration" integer, commitment bytea, signature bytea);
    v_group_id := v_keyring."groupId";
    IF v_l.group_id IS DISTINCT FROM v_group_id
       OR p_new_group_profile_ct IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF COALESCE(jsonb_typeof(p_new_group_room_key), 'null') <> 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(p_new_group_room_key)) <> 2
       OR NOT (p_new_group_room_key ?& ARRAY['epoch', 'ct'])
       OR jsonb_typeof(p_new_group_room_key->'epoch') <> 'number'
       OR (p_new_group_room_key->>'epoch') <> '1'
       OR jsonb_typeof(p_new_group_room_key->'ct') <> 'string'
       OR (p_new_group_room_key->>'ct') !~ '^\\x([0-9a-f]{2})+$' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    SELECT k.epoch, k.ct INTO v_room_key_epoch, v_room_key_ct
    FROM jsonb_to_record(p_new_group_room_key) AS k(epoch integer, ct bytea);
    IF octet_length(v_room_key_ct) > 256 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    PERFORM public.create_group(
      v_group_id, p_new_group_profile_ct, ARRAY[]::uuid[], v_keyring.wraps,
      v_keyring.commitment, v_keyring.signature, v_keyring."creatorGeneration");
    PERFORM public.lock_group(v_group_id);
  END IF;

  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND OR v_room.status <> 'closed' OR EXISTS (
    SELECT 1 FROM public.assignment_room_items i
    WHERE i.room_id = p_room_id
      AND i.quantity_milliunits::bigint * 120 <> (
        SELECT COALESCE(sum(c.ticks), 0)
        FROM public.assignment_room_claims c
        JOIN public.assignment_room_participants p ON p.room_id = c.room_id AND p.id = c.participant_id
        WHERE c.room_id = i.room_id AND c.item_id = i.id AND p.removed_at IS NULL)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = CASE v_room.status
      WHEN 'cancelled' THEN 'room_cancelled' WHEN 'finalized' THEN 'invalid_operation' ELSE 'room_incomplete' END;
  END IF;
  IF v_room.revision <> p_expected_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  -- The expected bindings follow the current routes; only guest ids come
  -- from the host, so any route change since preparation reads as stale.
  SELECT jsonb_agg(CASE
           WHEN public.room_participant_routes_to_account(p_room_id, p.user_id)
             THEN jsonb_build_object('roomParticipantId', p.id, 'kind', 'user', 'participantId', p.user_id)
           ELSE jsonb_build_object('roomParticipantId', p.id, 'kind', 'guest', 'participantId', (
             SELECT b->'participantId' FROM jsonb_array_elements(p_bindings) AS b
             WHERE b->>'roomParticipantId' = p.id::text LIMIT 1))
         END ORDER BY p.id)
    INTO v_bindings
  FROM public.assignment_room_participants p
  WHERE p.room_id = p_room_id AND p.removed_at IS NULL;
  IF p_bindings IS DISTINCT FROM v_bindings THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;
  IF v_l.participant_user_ids IS DISTINCT FROM ARRAY(
       SELECT (b->>'participantId')::uuid FROM jsonb_array_elements(v_bindings) AS b
       WHERE b->>'kind' = 'user' ORDER BY 1)
     OR v_l.guest_ids IS DISTINCT FROM ARRAY(
       SELECT (b->>'participantId')::uuid FROM jsonb_array_elements(v_bindings) AS b
       WHERE b->>'kind' = 'guest' ORDER BY 1) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF cardinality(v_l.guest_ids) = 0 THEN
    IF COALESCE(jsonb_typeof(p_guest_keyring), 'null') <> 'null' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  ELSE
    IF NOT COALESCE(p_guest_keyring ?& ARRAY['epoch', 'ct'], false)
       OR (SELECT count(*) FROM jsonb_object_keys(p_guest_keyring)) <> 2
       OR jsonb_typeof(p_guest_keyring->'epoch') <> 'number'
       OR (p_guest_keyring->>'ct') !~ '^\\x([0-9a-f]{2})+$' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    SELECT k.epoch, k.ct INTO v_guest_epoch, v_guest_ct FROM jsonb_to_record(p_guest_keyring) AS k(epoch integer, ct bytea);
    IF octet_length(v_guest_ct) > 65536 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_guest_epoch IS DISTINCT FROM (SELECT current_epoch FROM public.groups WHERE id = v_group_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
    END IF;
  END IF;

  FOR v_user_id IN
    SELECT (b->>'participantId')::uuid FROM jsonb_array_elements(v_bindings) AS b
    WHERE b->>'kind' = 'user' ORDER BY 1
  LOOP
    IF NOT public.is_member_or_invited(v_group_id, v_user_id) THEN
      PERFORM public.invite_member(v_group_id, v_user_id, (
        SELECT COALESCE(jsonb_agg(w.value ORDER BY w.ordinality), '[]'::jsonb)
        FROM jsonb_array_elements(COALESCE(p_invitee_wraps, '[]'::jsonb)) WITH ORDINALITY AS w(value, ordinality)
        WHERE w.value->>'recipientId' = v_user_id::text));
    END IF;
  END LOOP;

  v_ack := public.append_ledger_expense_version(
    v_l.group_id, v_l.expense_id, v_l.version_no, v_l.epoch, v_l.author_generation, v_l.schema_version,
    v_l.lifecycle, v_l.participant_user_ids, v_l.money_ct, v_l.content_ct, v_l.prev_hash, v_l.signature,
    v_l.version_hash, v_l.guest_ids, v_l.client_id, NULL, NULL, p_room_id, v_l.room_bill_ct);

  UPDATE public.assignment_rooms
  SET ledger_expense_id = p_room_id, status = 'finalized', revision = revision + 1,
      guest_keyring_ct = v_guest_ct, guest_keyring_epoch = v_guest_epoch,
      room_key_ct = COALESCE(v_room_key_ct, room_key_ct),
      room_key_epoch = COALESCE(v_room_key_epoch, room_key_epoch)
  WHERE id = p_room_id;
  UPDATE public.assignment_room_participants p
  SET ledger_guest_id = (b->>'participantId')::uuid
  FROM jsonb_array_elements(v_bindings) AS b
  WHERE p.room_id = p_room_id AND b->>'kind' = 'guest' AND p.id = (b->>'roomParticipantId')::uuid;

  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN jsonb_build_object(
    'room', public.sealed_assignment_room_snapshot(
      p_room_id,
      (SELECT p.id FROM public.assignment_room_participants p WHERE p.room_id = p_room_id AND p.ordinal = 0),
      true
    ),
    'ack', v_ack || jsonb_build_object('groupId', v_group_id)
  );
EXCEPTION
  WHEN data_exception THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
END;
$_$;


ALTER FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb") OWNER TO "postgres";

--
-- Name: FUNCTION "finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb") TO "authenticated";


--
-- Name: get_assignment_room("uuid", "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_assignment_room"("p_room_id" "uuid", "p_member_token" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := auth.uid();
  v_host uuid;
  v_status text;
  v_participant_id uuid;
  v_member_digest bytea;
BEGIN
  IF p_room_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  IF p_member_token IS NULL THEN
    IF v_actor IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
    END IF;
    SELECT r.host_user_id, r.status, p.id
    INTO v_host, v_status, v_participant_id
    FROM public.assignment_rooms r
    JOIN public.assignment_room_participants p
      ON p.room_id = r.id
     AND p.user_id = r.host_user_id
     AND p.removed_at IS NULL
    WHERE r.id = p_room_id;
    IF NOT FOUND OR v_actor <> v_host THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
    END IF;
    IF v_status = 'cancelled' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
    END IF;
    RETURN public.assignment_room_view(p_room_id, v_participant_id, true);
  END IF;

  IF p_member_token !~ '^armm1_[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  v_member_digest := extensions.digest(convert_to(p_member_token, 'UTF8'), 'sha256');

  SELECT m.participant_id INTO v_participant_id
  FROM guest_credentials.assignment_room_members m
  JOIN public.assignment_room_participants p
    ON p.room_id = m.room_id AND p.id = m.participant_id
  JOIN public.assignment_rooms r ON r.id = m.room_id
  WHERE m.room_id = p_room_id
    AND m.token_digest = v_member_digest
    AND m.revoked_at IS NULL
    AND m.expires_at > statement_timestamp()
    AND p.removed_at IS NULL
    AND r.status <> 'cancelled';
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  RETURN public.assignment_room_view(p_room_id, v_participant_id, false);
END;
$_$;


ALTER FUNCTION "public"."get_assignment_room"("p_room_id" "uuid", "p_member_token" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "get_assignment_room"("p_room_id" "uuid", "p_member_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_assignment_room"("p_room_id" "uuid", "p_member_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_assignment_room"("p_room_id" "uuid", "p_member_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_assignment_room"("p_room_id" "uuid", "p_member_token" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."get_assignment_room"("p_room_id" "uuid", "p_member_token" "text") TO "authenticated";


--
-- Name: get_assignment_room_initial_bill("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_assignment_room_initial_bill"("p_room_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group_id uuid;
  v_bill bytea;
BEGIN
  SELECT v.group_id, v.room_bill_ct INTO v_group_id, v_bill
  FROM public.assignment_rooms r
  JOIN public.ledger_expense_versions v
    ON v.expense_id = r.ledger_expense_id AND v.version_no = 1
  WHERE r.id = p_room_id AND r.host_user_id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  PERFORM public.assert_member(v_group_id, v_actor);
  RETURN '\x' || encode(v_bill, 'hex');
END;
$$;


ALTER FUNCTION "public"."get_assignment_room_initial_bill"("p_room_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "get_assignment_room_initial_bill"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_assignment_room_initial_bill"("p_room_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_assignment_room_initial_bill"("p_room_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_assignment_room_initial_bill"("p_room_id" "uuid") TO "authenticated";


--
-- Name: get_assignment_room_key("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_assignment_room_key"("p_room_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_room public.assignment_rooms%ROWTYPE;
  v_group_id uuid;
BEGIN
  IF p_room_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;

  IF v_actor = v_room.host_user_id THEN
    IF v_room.room_owner_key_ct IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    RETURN jsonb_build_object(
      'kind', 'owner',
      'ct', '\x' || encode(v_room.room_owner_key_ct, 'hex')
    );
  END IF;

  IF v_room.group_target->>'kind' = 'existing' THEN
    v_group_id := (v_room.group_target->>'groupId')::uuid;
  ELSIF v_room.ledger_expense_id IS NOT NULL THEN
    SELECT e.group_id INTO v_group_id FROM public.ledger_expenses e WHERE e.id = v_room.ledger_expense_id;
  END IF;
  IF v_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
  IF NOT public.is_member(v_group_id, v_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.assignment_room_participants p
    WHERE p.room_id = p_room_id AND p.user_id = v_actor AND p.removed_at IS NULL
  ) THEN
    IF EXISTS (
      SELECT 1 FROM public.assignment_room_participants p
      WHERE p.room_id = p_room_id AND p.user_id = v_actor
    ) OR EXISTS (
      SELECT 1 FROM public.user_blocks b
      WHERE (b.blocker_id = v_actor AND b.blocked_id = v_room.host_user_id)
         OR (b.blocker_id = v_room.host_user_id AND b.blocked_id = v_actor)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
    END IF;
    IF v_room.status <> 'open' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
    END IF;
  END IF;

  IF v_room.room_key_ct IS NULL OR v_room.room_key_epoch IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  RETURN jsonb_build_object(
    'kind', 'group',
    'groupId', v_group_id,
    'epoch', v_room.room_key_epoch,
    'ct', '\x' || encode(v_room.room_key_ct, 'hex')
  );
END;
$$;


ALTER FUNCTION "public"."get_assignment_room_key"("p_room_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "get_assignment_room_key"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_assignment_room_key"("p_room_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_assignment_room_key"("p_room_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_assignment_room_key"("p_room_id" "uuid") TO "authenticated";


--
-- Name: get_assignment_room_ledger_completion("uuid", "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_view jsonb;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_expense public.ledger_expenses%ROWTYPE;
  v_head public.ledger_expense_versions%ROWTYPE;
  v_identity uuid;
  v_guest_open boolean;
  v_status public.member_status;
  v_excluded boolean;
  v_action jsonb := jsonb_build_object('kind', 'unavailable');
BEGIN
  v_view := public.get_assignment_room(p_room_id, p_member_token);
  SELECT * INTO v_participant FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND id = (v_view->'room'->>'selfParticipantId')::uuid;
  SELECT e.* INTO v_expense
  FROM public.assignment_rooms r
  JOIN public.ledger_expenses e ON e.id = r.ledger_expense_id
  WHERE r.id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_incomplete';
  END IF;
  SELECT * INTO v_head FROM public.ledger_expense_versions
  WHERE expense_id = v_expense.id AND version_no = v_expense.current_version_no;

  v_identity := COALESCE(v_participant.user_id, (
    SELECT g.claimed_by FROM public.ledger_guests g WHERE g.id = v_participant.ledger_guest_id));
  v_guest_open := v_participant.user_id IS NULL
    AND v_expense.status = 'active'
    AND v_participant.ledger_guest_id = ANY (v_head.guest_ids)
    AND EXISTS (
      SELECT 1 FROM public.ledger_guests g
      WHERE g.id = v_participant.ledger_guest_id AND g.claimed_by IS NULL
    );
  v_excluded := EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = v_expense.group_id AND user_id = v_actor
  );

  IF v_actor IS NULL THEN
    IF v_participant.user_id IS NOT NULL OR v_guest_open THEN
      v_action := jsonb_build_object('kind', 'sign_in');
    END IF;
  ELSIF v_actor = v_identity THEN
    SELECT status INTO v_status FROM public.group_members
    WHERE group_id = v_expense.group_id AND user_id = v_actor;
    IF v_status = 'accepted' OR (v_status = 'invited' AND v_expense.status = 'active' AND NOT v_excluded) THEN
      v_action := jsonb_build_object(
        'kind', CASE WHEN v_status = 'accepted' THEN 'view_expense' ELSE 'accept_invitation' END,
        'expenseId', v_expense.id,
        'groupId', v_expense.group_id
      );
    END IF;
  ELSIF v_guest_open
    AND NOT (v_actor = ANY (v_head.participant_user_ids))
    AND NOT v_excluded
    AND EXISTS (
      SELECT 1 FROM public.groups g
      WHERE g.id = v_expense.group_id AND (g.kind <> 'dm' OR v_actor IN (g.dm_user_a, g.dm_user_b))
    ) THEN
    v_action := jsonb_build_object('kind', 'claim_guest');
  END IF;

  RETURN jsonb_build_object(
    'roomId', p_room_id,
    'versionNo', v_head.version_no,
    'lifecycle', v_head.lifecycle,
    'billCt', '\x' || encode(v_head.room_bill_ct, 'hex'),
    'action', v_action
  );
END;
$$;


ALTER FUNCTION "public"."get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text") TO "authenticated";


--
-- Name: get_room_finalization_participants("uuid", bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_room_finalization_participants"("p_room_id" "uuid", "p_expected_revision" bigint) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_room public.assignment_rooms%ROWTYPE;
BEGIN
  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id;
  IF NOT FOUND OR v_room.host_user_id <> public.current_user_id() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  IF v_room.status <> 'closed' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = CASE v_room.status
      WHEN 'cancelled' THEN 'room_cancelled' WHEN 'finalized' THEN 'invalid_operation' ELSE 'room_incomplete' END;
  END IF;
  IF v_room.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;
  RETURN (
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'roomParticipantId', p.id,
      'userId', CASE WHEN public.room_participant_routes_to_account(p_room_id, p.user_id) THEN p.user_id END
    ) ORDER BY p.id), '[]'::jsonb)
    FROM public.assignment_room_participants p
    WHERE p.room_id = p_room_id AND p.removed_at IS NULL
  );
END;
$$;


ALTER FUNCTION "public"."get_room_finalization_participants"("p_room_id" "uuid", "p_expected_revision" bigint) OWNER TO "postgres";

--
-- Name: FUNCTION "get_room_finalization_participants"("p_room_id" "uuid", "p_expected_revision" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_room_finalization_participants"("p_room_id" "uuid", "p_expected_revision" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_room_finalization_participants"("p_room_id" "uuid", "p_expected_revision" bigint) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_room_finalization_participants"("p_room_id" "uuid", "p_expected_revision" bigint) TO "authenticated";


--
-- Name: join_assignment_room("uuid", "text", "text", "uuid", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := auth.uid();
  v_room public.assignment_rooms%ROWTYPE;
  v_access guest_credentials.assignment_room_access%ROWTYPE;
  v_member guest_credentials.assignment_room_members%ROWTYPE;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_join_digest bytea;
  v_member_digest bytea;
  v_active_count integer;
  v_next_ordinal integer;
  v_group_kind public.group_kind;
  v_dm_user_a uuid;
  v_dm_user_b uuid;
  v_dm_room boolean := false;
BEGIN
  IF p_room_id IS NULL
     OR p_join_token IS NULL
     OR p_join_token !~ '^armj1_[A-Za-z0-9_-]{43}$'
     OR p_member_token IS NULL
     OR p_member_token !~ '^armm1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  IF p_participant_id IS NULL
     OR p_person_ct IS NULL
     OR pg_catalog.octet_length(p_person_ct) NOT BETWEEN 29 AND 2048
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_join_digest := extensions.digest(convert_to(p_join_token, 'UTF8'), 'sha256');
  v_member_digest := extensions.digest(convert_to(p_member_token, 'UTF8'), 'sha256');

  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT m.* INTO v_member
  FROM guest_credentials.assignment_room_members m
  JOIN public.assignment_room_participants p
    ON p.room_id = m.room_id AND p.id = m.participant_id
  WHERE m.room_id = p_room_id AND m.token_digest = v_member_digest
  FOR UPDATE OF m, p;
  IF FOUND THEN
    SELECT * INTO v_participant
    FROM public.assignment_room_participants
    WHERE room_id = v_member.room_id AND id = v_member.participant_id
    FOR UPDATE;
    IF v_room.status = 'cancelled'
       OR v_member.revoked_at IS NOT NULL
       OR v_member.expires_at <= clock_timestamp()
       OR v_participant.removed_at IS NOT NULL
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;
    RETURN public.sealed_assignment_room_snapshot(
      p_room_id,
      v_participant.id,
      v_actor IS NOT NULL AND v_actor = v_room.host_user_id
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM guest_credentials.assignment_room_members
    WHERE token_digest = v_member_digest
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT * INTO v_access
  FROM guest_credentials.assignment_room_access
  WHERE room_id = p_room_id
  FOR UPDATE;
  IF NOT FOUND
     OR v_access.join_digest <> v_join_digest
     OR v_access.join_expires_at <= clock_timestamp()
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  IF v_room.status <> 'open' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;

  IF v_room.group_target->>'kind' = 'existing' THEN
    SELECT g.kind, g.dm_user_a, g.dm_user_b
      INTO v_group_kind, v_dm_user_a, v_dm_user_b
    FROM public.groups g
    WHERE g.id = (v_room.group_target->>'groupId')::uuid;
    v_dm_room := v_group_kind IS NOT DISTINCT FROM 'dm';
  END IF;
  IF v_dm_room AND (v_actor IS NULL
     OR (v_actor IS DISTINCT FROM v_dm_user_a AND v_actor IS DISTINCT FROM v_dm_user_b)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_room_pair_only';
  END IF;

  IF v_actor IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.user_blocks b
       WHERE (b.blocker_id = v_actor AND b.blocked_id = v_room.host_user_id)
          OR (b.blocker_id = v_room.host_user_id AND b.blocked_id = v_actor)
     )
     AND EXISTS (
       SELECT 1 FROM public.users WHERE id = v_actor AND onboarded
     ) THEN
    SELECT * INTO v_participant
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id AND user_id = v_actor AND removed_at IS NULL
    FOR UPDATE;
    IF FOUND THEN
      SELECT * INTO v_member
      FROM guest_credentials.assignment_room_members
      WHERE room_id = p_room_id AND participant_id = v_participant.id
      FOR UPDATE;
      IF FOUND AND v_member.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
      END IF;

      INSERT INTO guest_credentials.assignment_room_members (
        room_id, participant_id, token_digest, expires_at, revoked_at
      ) VALUES (
        p_room_id, v_participant.id, v_member_digest,
        clock_timestamp() + interval '30 days', NULL
      )
      ON CONFLICT (room_id, participant_id) DO UPDATE
      SET token_digest = EXCLUDED.token_digest,
          expires_at = EXCLUDED.expires_at,
          revoked_at = NULL;

      RETURN public.sealed_assignment_room_snapshot(
        p_room_id,
        v_participant.id,
        v_actor = v_room.host_user_id
      );
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.assignment_room_participants
      WHERE room_id = p_room_id AND user_id = v_actor
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;

    IF v_room.group_target->>'kind' = 'existing' AND EXISTS (
      SELECT 1
      FROM public.group_member_exclusions
      WHERE group_id = (v_room.group_target->>'groupId')::uuid
        AND user_id = v_actor
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
    END IF;

    SELECT (count(*) FILTER (WHERE removed_at IS NULL))::integer,
           COALESCE(max(ordinal), -1) + 1
    INTO v_active_count, v_next_ordinal
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id;
    IF v_active_count >= 50 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'too_many_participants';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.assignment_room_participants
      WHERE room_id = p_room_id AND id = p_participant_id
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    INSERT INTO public.assignment_room_participants (
      room_id, id, ordinal, user_id, person_ct
    ) VALUES (
      p_room_id, p_participant_id, v_next_ordinal, v_actor, p_person_ct
    ) RETURNING * INTO v_participant;

    INSERT INTO guest_credentials.assignment_room_members (
      room_id, participant_id, token_digest, expires_at
    ) VALUES (
      p_room_id, v_participant.id, v_member_digest,
      clock_timestamp() + interval '30 days'
    );

    UPDATE public.assignment_rooms
    SET revision = revision + 1
    WHERE id = p_room_id;
    PERFORM public.broadcast_assignment_room(p_room_id);
    RETURN public.sealed_assignment_room_snapshot(p_room_id, v_participant.id, v_actor = v_room.host_user_id);
  END IF;

  IF v_dm_room THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_room_pair_only';
  END IF;

  SELECT (count(*) FILTER (WHERE removed_at IS NULL))::integer,
         COALESCE(max(ordinal), -1) + 1
  INTO v_active_count, v_next_ordinal
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id;
  IF v_active_count >= 50 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'too_many_participants';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.assignment_room_participants
    WHERE room_id = p_room_id AND id = p_participant_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  INSERT INTO public.assignment_room_participants (
    room_id, id, ordinal, user_id, person_ct
  ) VALUES (
    p_room_id, p_participant_id, v_next_ordinal, NULL, p_person_ct
  ) RETURNING * INTO v_participant;

  INSERT INTO guest_credentials.assignment_room_members (
    room_id, participant_id, token_digest, expires_at
  ) VALUES (
    p_room_id, v_participant.id, v_member_digest,
    clock_timestamp() + interval '30 days'
  );

  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;
  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN public.sealed_assignment_room_snapshot(p_room_id, v_participant.id, false);
END;
$_$;


ALTER FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") TO "service_role";


--
-- Name: list_hosted_assignment_rooms(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."list_hosted_assignment_rooms"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();
  RETURN jsonb_build_object('rooms', COALESCE((
    SELECT jsonb_agg(v.room ORDER BY v.created_at DESC, v.id DESC)
    FROM (
      SELECT public.assignment_room_summary_json(r.id) AS room, r.created_at, r.id
      FROM public.assignment_rooms r
      WHERE r.host_user_id = v_actor
        AND r.status IN ('open', 'closed')
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT 20
    ) v
  ), '[]'::jsonb));
END;
$$;


ALTER FUNCTION "public"."list_hosted_assignment_rooms"() OWNER TO "postgres";

--
-- Name: FUNCTION "list_hosted_assignment_rooms"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_hosted_assignment_rooms"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_hosted_assignment_rooms"() TO "service_role";
GRANT ALL ON FUNCTION "public"."list_hosted_assignment_rooms"() TO "authenticated";


--
-- Name: list_my_open_assignment_rooms(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."list_my_open_assignment_rooms"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();
  RETURN jsonb_build_object('rooms', COALESCE((
    SELECT jsonb_agg(v.room ORDER BY v.created_at DESC, v.id DESC)
    FROM public.group_members gm
    CROSS JOIN LATERAL (
      SELECT public.assignment_room_summary_json(r.id)
             || jsonb_build_object('joined', EXISTS (
                 SELECT 1
                 FROM public.assignment_room_participants p
                 WHERE p.room_id = r.id
                   AND p.user_id = v_actor
                   AND p.removed_at IS NULL
               )) AS room,
             r.created_at,
             r.id
      FROM public.assignment_rooms r
      WHERE r.status = 'open'
        AND r.group_target->>'kind' = 'existing'
        AND (r.group_target->>'groupId')::uuid = gm.group_id
        -- A caller whose participant row the host removed (and who has no
        -- active row anymore) must not see the room: enter would answer
        -- invalid_token, so the card would dangle forever.
        AND NOT (
          EXISTS (
            SELECT 1
            FROM public.assignment_room_participants p
            WHERE p.room_id = r.id
              AND p.user_id = v_actor
              AND p.removed_at IS NOT NULL
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.assignment_room_participants p
            WHERE p.room_id = r.id
              AND p.user_id = v_actor
              AND p.removed_at IS NULL
          )
        )
        -- A block between caller and host hides the room unless the caller
        -- already has an active row in it.
        AND NOT (
          EXISTS (
            SELECT 1 FROM public.user_blocks b
            WHERE (b.blocker_id = v_actor AND b.blocked_id = r.host_user_id)
               OR (b.blocker_id = r.host_user_id AND b.blocked_id = v_actor)
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.assignment_room_participants p
            WHERE p.room_id = r.id
              AND p.user_id = v_actor
              AND p.removed_at IS NULL
          )
        )
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT 20
    ) v
    WHERE gm.user_id = v_actor
      AND gm.status = 'accepted'
  ), '[]'::jsonb));
END;
$$;


ALTER FUNCTION "public"."list_my_open_assignment_rooms"() OWNER TO "postgres";

--
-- Name: FUNCTION "list_my_open_assignment_rooms"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_my_open_assignment_rooms"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_my_open_assignment_rooms"() TO "service_role";
GRANT ALL ON FUNCTION "public"."list_my_open_assignment_rooms"() TO "authenticated";


--
-- Name: list_open_assignment_rooms("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."list_open_assignment_rooms"("p_group_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();
  PERFORM public.assert_member(p_group_id, v_actor);
  RETURN jsonb_build_object('rooms', COALESCE((
    SELECT jsonb_agg(v.room ORDER BY v.created_at DESC, v.id DESC)
    FROM (
      SELECT public.assignment_room_summary_json(r.id)
             || jsonb_build_object('joined', EXISTS (
                 SELECT 1
                 FROM public.assignment_room_participants p
                 WHERE p.room_id = r.id
                   AND p.user_id = v_actor
                   AND p.removed_at IS NULL
               )) AS room,
             r.created_at,
             r.id
      FROM public.assignment_rooms r
      WHERE r.status = 'open'
        AND r.group_target->>'kind' = 'existing'
        AND (r.group_target->>'groupId')::uuid = p_group_id
        -- A caller whose participant row the host removed (and who has no
        -- active row anymore) must not see the room: enter would answer
        -- invalid_token, so the card would dangle forever.
        AND NOT (
          EXISTS (
            SELECT 1
            FROM public.assignment_room_participants p
            WHERE p.room_id = r.id
              AND p.user_id = v_actor
              AND p.removed_at IS NOT NULL
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.assignment_room_participants p
            WHERE p.room_id = r.id
              AND p.user_id = v_actor
              AND p.removed_at IS NULL
          )
        )
        AND NOT (
          EXISTS (
            SELECT 1 FROM public.user_blocks b
            WHERE (b.blocker_id = v_actor AND b.blocked_id = r.host_user_id)
               OR (b.blocker_id = r.host_user_id AND b.blocked_id = v_actor)
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.assignment_room_participants p
            WHERE p.room_id = r.id
              AND p.user_id = v_actor
              AND p.removed_at IS NULL
          )
        )
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT 20
    ) v
  ), '[]'::jsonb));
END;
$$;


ALTER FUNCTION "public"."list_open_assignment_rooms"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "list_open_assignment_rooms"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_open_assignment_rooms"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_open_assignment_rooms"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."list_open_assignment_rooms"("p_group_id" "uuid") TO "authenticated";


--
-- Name: redeem_assignment_room_ledger_guest("uuid", "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."redeem_assignment_room_ledger_guest"("p_room_id" "uuid", "p_member_token" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := public.current_user_id();
  v_digest bytea;
  v_group_id uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_guest public.ledger_guests%ROWTYPE;
  v_ack jsonb;
  v_keyring jsonb;
BEGIN
  IF p_room_id IS NULL OR p_member_token IS NULL OR p_member_token !~ '^armm1_[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  v_digest := extensions.digest(convert_to(p_member_token, 'UTF8'), 'sha256');

  SELECT e.group_id INTO v_group_id
  FROM public.assignment_rooms r
  JOIN public.ledger_expenses e ON e.id = r.ledger_expense_id
  WHERE r.id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = CASE
      WHEN EXISTS (SELECT 1 FROM public.assignment_rooms WHERE id = p_room_id) THEN 'room_incomplete'
      ELSE 'invalid_token' END;
  END IF;
  PERFORM public.lock_group(v_group_id);

  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id FOR UPDATE;
  SELECT p.* INTO v_participant
  FROM guest_credentials.assignment_room_members m
  JOIN public.assignment_room_participants p ON p.room_id = m.room_id AND p.id = m.participant_id
  WHERE m.room_id = p_room_id
    AND m.token_digest = v_digest
    AND m.revoked_at IS NULL
    AND m.expires_at > clock_timestamp()
    AND p.removed_at IS NULL
  FOR UPDATE OF p, m;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  IF v_participant.user_id IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;
  IF v_participant.ledger_guest_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT * INTO v_guest FROM public.ledger_guests WHERE id = v_participant.ledger_guest_id;
  IF v_guest.claimed_by IS NOT NULL AND v_guest.claimed_by = v_actor THEN
    v_ack := jsonb_build_object(
      'groupId', v_group_id,
      'expenseId', v_room.ledger_expense_id,
      'ledgerVersion', v_guest.claimed_seq,
      'eventId', (
        SELECT e.id FROM public.group_events e
        WHERE e.group_id = v_group_id
          AND e.kind = 'guest_claimed'
          AND e.subject_user_id = v_actor
          AND e.payload->>'guestId' = v_guest.id::text
        ORDER BY e.id DESC
        LIMIT 1
      )
    );
  ELSE
    v_ack := public.claim_ledger_guest_participant(v_participant.ledger_guest_id);
  END IF;

  SELECT jsonb_build_object(
           'groupId', g.id,
           'currentEpoch', g.current_epoch,
           'sealedKeyring', '\x' || encode(v_room.guest_keyring_ct, 'hex'))
    INTO v_keyring
  FROM public.groups g
  WHERE g.id = v_group_id
    AND g.current_epoch = v_room.guest_keyring_epoch
    AND g.rotation_required_at IS NULL;

  RETURN jsonb_build_object('ack', v_ack, 'keyring', v_keyring);
END;
$_$;


ALTER FUNCTION "public"."redeem_assignment_room_ledger_guest"("p_room_id" "uuid", "p_member_token" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "redeem_assignment_room_ledger_guest"("p_room_id" "uuid", "p_member_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."redeem_assignment_room_ledger_guest"("p_room_id" "uuid", "p_member_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."redeem_assignment_room_ledger_guest"("p_room_id" "uuid", "p_member_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."redeem_assignment_room_ledger_guest"("p_room_id" "uuid", "p_member_token" "text") TO "authenticated";


--
-- Name: refresh_assignment_room_member("uuid", "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := auth.uid();
  v_room public.assignment_rooms%ROWTYPE;
  v_participant_id uuid;
  v_member_digest bytea;
BEGIN
  IF p_room_id IS NULL
     OR p_member_token IS NULL
     OR p_member_token !~ '^armm1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  v_member_digest := extensions.digest(convert_to(p_member_token, 'UTF8'), 'sha256');

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND OR v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT m.participant_id INTO v_participant_id
  FROM guest_credentials.assignment_room_members m
  JOIN public.assignment_room_participants p
    ON p.room_id = m.room_id AND p.id = m.participant_id
  WHERE m.room_id = p_room_id
    AND m.token_digest = v_member_digest
    AND m.revoked_at IS NULL
    AND m.expires_at > clock_timestamp()
    AND p.removed_at IS NULL
  FOR UPDATE OF m, p;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  UPDATE guest_credentials.assignment_room_members
  SET expires_at = clock_timestamp() + interval '30 days'
  WHERE room_id = p_room_id AND participant_id = v_participant_id;

  RETURN public.assignment_room_view(
    p_room_id,
    v_participant_id,
    v_actor IS NOT NULL AND v_actor = v_room.host_user_id
  );
END;
$_$;


ALTER FUNCTION "public"."refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text") TO "authenticated";


--
-- Name: remove_assignment_room_participant("uuid", "uuid", bigint, "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_access guest_credentials.assignment_room_access%ROWTYPE;
  v_host_participant_id uuid;
  v_old_topic text;
  v_new_topic text;
BEGIN
  v_actor := public.current_user_id();
  IF p_room_id IS NULL OR p_participant_id IS NULL
     OR p_expected_revision IS NULL OR p_expected_revision < 1
     OR p_join_token IS NULL
     OR p_join_token !~ '^armj1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  IF v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  -- A closed room is still correctable by its host: the review screen needs a
  -- way out when someone's group permission changed after they joined.
  IF v_room.status NOT IN ('open', 'closed') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;
  IF v_room.revision <> p_expected_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  SELECT * INTO v_participant
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND id = p_participant_id
  FOR UPDATE;
  IF NOT FOUND OR v_participant.removed_at IS NOT NULL OR v_participant.ordinal = 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_access
  FROM guest_credentials.assignment_room_access
  WHERE room_id = p_room_id
  FOR UPDATE;
  v_old_topic := v_access.broadcast_topic;

  UPDATE public.assignment_room_participants
  SET removed_at = clock_timestamp()
  WHERE room_id = p_room_id AND id = p_participant_id;
  DELETE FROM public.assignment_room_claims
  WHERE room_id = p_room_id AND participant_id = p_participant_id;
  UPDATE guest_credentials.assignment_room_members
  SET revoked_at = clock_timestamp()
  WHERE room_id = p_room_id
    AND participant_id = p_participant_id
    AND revoked_at IS NULL;

  v_new_topic := 'assignment:' || p_room_id::text || ':' || rtrim(
    translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'),
    '='
  );
  UPDATE guest_credentials.assignment_room_access
  SET join_digest = extensions.digest(convert_to(p_join_token, 'UTF8'), 'sha256'),
      join_expires_at = clock_timestamp() + interval '7 days',
      broadcast_topic = v_new_topic
  WHERE room_id = p_room_id;
  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;

  SELECT id INTO v_host_participant_id
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND user_id = v_actor AND removed_at IS NULL;
  PERFORM public.broadcast_assignment_room(p_room_id, 'access_changed', v_old_topic);
  RETURN public.assignment_room_view(p_room_id, v_host_participant_id, true);
END;
$_$;


ALTER FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") TO "authenticated";


--
-- Name: room_ledger_version_fields("jsonb", "text"[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."room_ledger_version_fields"("p_args" "jsonb", "p_extra_keys" "text"[]) RETURNS TABLE("group_id" "uuid", "expense_id" "uuid", "version_no" integer, "epoch" integer, "author_generation" integer, "schema_version" smallint, "lifecycle" "public"."expense_status", "participant_user_ids" "uuid"[], "money_ct" "bytea", "content_ct" "bytea", "prev_hash" "bytea", "signature" "bytea", "version_hash" "bytea", "guest_ids" "uuid"[], "client_id" "uuid", "expected_version_no" integer, "room_bill_ct" "bytea")
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
BEGIN
  IF ARRAY(SELECT jsonb_object_keys(p_args) ORDER BY 1) IS DISTINCT FROM ARRAY(
       SELECT unnest(ARRAY[
         'p_group_id', 'p_expense_id', 'p_version_no', 'p_epoch', 'p_author_generation',
         'p_schema_version', 'p_lifecycle', 'p_participant_user_ids', 'p_money_ct',
         'p_content_ct', 'p_prev_hash', 'p_signature', 'p_version_hash', 'p_guest_ids'
       ] || p_extra_keys) ORDER BY 1)
     OR EXISTS (
       SELECT 1 FROM jsonb_each(p_args) AS f(key, value)
       WHERE f.key IN ('p_money_ct', 'p_content_ct', 'p_prev_hash', 'p_signature', 'p_version_hash', 'p_room_bill_ct')
         AND (jsonb_typeof(f.value) <> 'string' OR f.value #>> '{}' !~ '^\\x([0-9a-f]{2})+$')
     ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  RETURN QUERY SELECT a.* FROM jsonb_to_record(p_args) AS a(
    p_group_id uuid, p_expense_id uuid, p_version_no integer, p_epoch integer,
    p_author_generation integer, p_schema_version smallint, p_lifecycle public.expense_status,
    p_participant_user_ids uuid[], p_money_ct bytea, p_content_ct bytea, p_prev_hash bytea,
    p_signature bytea, p_version_hash bytea, p_guest_ids uuid[], p_client_id uuid,
    p_expected_version_no integer, p_room_bill_ct bytea
  );
EXCEPTION
  WHEN data_exception THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
END;
$_$;


ALTER FUNCTION "public"."room_ledger_version_fields"("p_args" "jsonb", "p_extra_keys" "text"[]) OWNER TO "postgres";

--
-- Name: FUNCTION "room_ledger_version_fields"("p_args" "jsonb", "p_extra_keys" "text"[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."room_ledger_version_fields"("p_args" "jsonb", "p_extra_keys" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."room_ledger_version_fields"("p_args" "jsonb", "p_extra_keys" "text"[]) TO "service_role";


--
-- Name: room_participant_routes_to_account("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."room_participant_routes_to_account"("p_room_id" "uuid", "p_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.assignment_rooms r
    JOIN public.users u ON u.id = p_user_id AND u.onboarded AND u.deleted_at IS NULL
    WHERE r.id = p_room_id
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE (b.blocker_id = p_user_id AND b.blocked_id = r.host_user_id)
           OR (b.blocker_id = r.host_user_id AND b.blocked_id = p_user_id)
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.group_member_exclusions e
        JOIN public.groups g ON g.id = e.group_id
        WHERE r.group_target->>'kind' = 'existing'
          AND e.group_id = (r.group_target->>'groupId')::uuid
          AND e.user_id = p_user_id
          AND g.creator_id <> r.host_user_id
      )
  );
$$;


ALTER FUNCTION "public"."room_participant_routes_to_account"("p_room_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "room_participant_routes_to_account"("p_room_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."room_participant_routes_to_account"("p_room_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."room_participant_routes_to_account"("p_room_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: rotate_assignment_room_join("uuid", "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."rotate_assignment_room_join"("p_room_id" "uuid", "p_join_token" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_host_participant_id uuid;
BEGIN
  v_actor := public.current_user_id();
  IF p_room_id IS NULL OR p_join_token IS NULL
     OR p_join_token !~ '^armj1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_room_host';
  END IF;
  IF v_room.status <> 'open' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;

  UPDATE guest_credentials.assignment_room_access
  SET join_digest = extensions.digest(convert_to(p_join_token, 'UTF8'), 'sha256'),
      join_expires_at = clock_timestamp() + interval '7 days'
  WHERE room_id = p_room_id;

  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;

  SELECT id INTO v_host_participant_id
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND user_id = v_actor AND removed_at IS NULL;

  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN public.assignment_room_view(p_room_id, v_host_participant_id, true);
END;
$_$;


ALTER FUNCTION "public"."rotate_assignment_room_join"("p_room_id" "uuid", "p_join_token" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "rotate_assignment_room_join"("p_room_id" "uuid", "p_join_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."rotate_assignment_room_join"("p_room_id" "uuid", "p_join_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rotate_assignment_room_join"("p_room_id" "uuid", "p_join_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."rotate_assignment_room_join"("p_room_id" "uuid", "p_join_token" "text") TO "authenticated";


--
-- Name: sealed_assignment_room_snapshot("uuid", "uuid", boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."sealed_assignment_room_snapshot"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_room public.assignment_rooms%ROWTYPE;
  v_is_host boolean;
  v_snapshot jsonb;
BEGIN
  IF p_self_participant_id IS NULL OR p_host IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;

  IF v_room.header_ct IS NULL OR v_room.summary_ct IS NULL
     OR (
       v_room.group_target <> '{"kind":"new"}'::jsonb
       AND (
         pg_catalog.jsonb_typeof(v_room.group_target->'kind') IS DISTINCT FROM 'string'
         OR v_room.group_target->>'kind' IS DISTINCT FROM 'existing'
         OR pg_catalog.jsonb_typeof(v_room.group_target->'groupId') IS DISTINCT FROM 'string'
         OR (v_room.group_target->>'groupId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
         OR (v_room.group_target - 'kind' - 'groupId') IS DISTINCT FROM '{}'::jsonb
       )
     )
     OR EXISTS (
       SELECT 1
       FROM public.assignment_room_items i
       WHERE i.room_id = p_room_id
         AND i.draft_ct IS NULL
     )
     OR EXISTS (
       SELECT 1
       FROM public.assignment_room_participants p
       WHERE p.room_id = p_room_id
         AND p.person_ct IS NULL
         AND p.identity_erased_at IS NULL
     )
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  v_is_host := p_host IS TRUE;

  v_snapshot := jsonb_build_object(
    'id', v_room.id,
    'revision', v_room.revision,
    'status', v_room.status,
    'headerCt', E'\\x' || pg_catalog.encode(v_room.header_ct, 'hex'),
    'summaryCt', E'\\x' || pg_catalog.encode(v_room.summary_ct, 'hex'),
    'selfParticipantId', p_self_participant_id,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id,
        'ordinal', i.ordinal,
        'revision', i.revision,
        'quantityMilliunits', i.quantity_milliunits,
        'ct', E'\\x' || pg_catalog.encode(i.draft_ct, 'hex')
      ) ORDER BY i.ordinal)
      FROM public.assignment_room_items i
      WHERE i.room_id = p_room_id
    ), '[]'::jsonb),
    'participants', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'ordinal', p.ordinal,
        'isGuest', p.user_id IS NULL OR (v_is_host AND EXISTS (
          SELECT 1
          FROM public.user_blocks b
          WHERE (b.blocker_id = p.user_id AND b.blocked_id = v_room.host_user_id)
             OR (b.blocker_id = v_room.host_user_id AND b.blocked_id = p.user_id)
        )),
        'removed', p.removed_at IS NOT NULL,
        'erased', p.identity_erased_at IS NOT NULL,
        'personCt', E'\\x' || pg_catalog.encode(p.person_ct, 'hex')
      ) ORDER BY p.ordinal)
      FROM public.assignment_room_participants p
      WHERE p.room_id = p_room_id
    ), '[]'::jsonb),
    'claims', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'itemId', c.item_id,
        'participantId', c.participant_id,
        'ticks', c.ticks
      ) ORDER BY i.ordinal, p.ordinal)
      FROM public.assignment_room_claims c
      JOIN public.assignment_room_items i
        ON i.room_id = c.room_id AND i.id = c.item_id
      JOIN public.assignment_room_participants p
        ON p.room_id = c.room_id AND p.id = c.participant_id
      WHERE c.room_id = p_room_id
    ), '[]'::jsonb),
    'topic', (
      SELECT a.broadcast_topic
      FROM guest_credentials.assignment_room_access a
      WHERE a.room_id = p_room_id
    )
  );

  IF NOT v_is_host THEN
    RETURN jsonb_build_object('role', 'participant', 'room', v_snapshot);
  END IF;

  RETURN jsonb_build_object(
    'role', 'host',
    'room', v_snapshot,
    'groupTarget', CASE
      WHEN v_room.group_target->>'kind' = 'existing'
        THEN jsonb_build_object(
          'kind', 'existing',
          'groupId', (v_room.group_target->>'groupId')::uuid
        )
      ELSE jsonb_build_object('kind', 'new')
    END,
    'participantRefs', COALESCE((
      SELECT jsonb_agg(
        CASE
          WHEN p.user_id IS NOT NULL AND NOT EXISTS (
            SELECT 1
            FROM public.user_blocks b
            WHERE (b.blocker_id = p.user_id AND b.blocked_id = v_room.host_user_id)
               OR (b.blocker_id = v_room.host_user_id AND b.blocked_id = p.user_id)
          )
            THEN jsonb_build_object(
              'participantId', p.id,
              'kind', 'user',
              'id', p.user_id
            )
          ELSE jsonb_build_object(
            'participantId', p.id,
            'kind', 'guest',
            'id', p.ledger_guest_id
          )
        END
        ORDER BY p.ordinal
      )
      FROM public.assignment_room_participants p
      WHERE p.room_id = p_room_id
    ), '[]'::jsonb)
  );
END;
$_$;


ALTER FUNCTION "public"."sealed_assignment_room_snapshot"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean) OWNER TO "postgres";

--
-- Name: FUNCTION "sealed_assignment_room_snapshot"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."sealed_assignment_room_snapshot"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean) FROM PUBLIC;


--
-- Name: sealed_assignment_room_summary("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."sealed_assignment_room_summary"("p_room_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object(
    'id', r.id,
    'groupId', CASE WHEN r.group_target->>'kind' = 'existing'
      THEN (r.group_target->>'groupId')::uuid END,
    'status', r.status,
    'revision', r.revision,
    'headerCt', E'\\x' || pg_catalog.encode(r.header_ct, 'hex'),
    'summaryCt', E'\\x' || pg_catalog.encode(r.summary_ct, 'hex'),
    'itemCount', (
      SELECT count(*) FROM public.assignment_room_items i WHERE i.room_id = r.id
    ),
    'ownedItemCount', (
      SELECT count(*)
      FROM public.assignment_room_items i
      WHERE i.room_id = r.id
        AND COALESCE((
          SELECT sum(c.ticks)
          FROM public.assignment_room_claims c
          JOIN public.assignment_room_participants p
            ON p.room_id = c.room_id AND p.id = c.participant_id
          WHERE c.room_id = i.room_id
            AND c.item_id = i.id
            AND p.removed_at IS NULL
        ), 0) = i.quantity_milliunits::bigint * 120
    ),
    'claimers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'participantId', p.id,
        'userId', p.user_id,
        'personCt', E'\\x' || pg_catalog.encode(p.person_ct, 'hex')
      ) ORDER BY p.ordinal)
      FROM public.assignment_room_participants p
      WHERE p.room_id = r.id
        AND p.removed_at IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.assignment_room_claims c
          WHERE c.room_id = r.id
            AND c.participant_id = p.id
        )
    ), '[]'::jsonb),
    'host', public.ledger_user_profile_json(r.host_user_id),
    'createdAt', to_jsonb(r.created_at),
    'expenseId', r.ledger_expense_id
  )
  FROM public.assignment_rooms r
  WHERE r.id = p_room_id;
$$;


ALTER FUNCTION "public"."sealed_assignment_room_summary"("p_room_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "sealed_assignment_room_summary"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."sealed_assignment_room_summary"("p_room_id" "uuid") FROM PUBLIC;


--
-- Name: sealed_room_opened_payload("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."sealed_room_opened_payload"("p_room_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('roomId', r.id)
  FROM public.assignment_rooms r
  WHERE r.id = p_room_id;
$$;


ALTER FUNCTION "public"."sealed_room_opened_payload"("p_room_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "sealed_room_opened_payload"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."sealed_room_opened_payload"("p_room_id" "uuid") FROM PUBLIC;


--
-- Name: set_assignment_room_claim("uuid", "text", "uuid", "uuid", bigint, bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := auth.uid();
  v_room public.assignment_rooms%ROWTYPE;
  v_item public.assignment_room_items%ROWTYPE;
  v_target public.assignment_room_participants%ROWTYPE;
  v_self_participant_id uuid;
  v_member_digest bytea;
  v_is_host boolean := false;
  v_current_ticks bigint;
  v_other_ticks bigint;
  v_capacity bigint;
BEGIN
  IF p_room_id IS NULL OR p_item_id IS NULL OR p_participant_id IS NULL
     OR p_expected_item_revision IS NULL OR p_expected_item_revision < 1
     OR p_ticks IS NULL OR p_ticks < 0 OR p_ticks > 119999999880
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF p_member_token IS NOT NULL
     AND p_member_token !~ '^armm1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  IF p_member_token IS NULL THEN
    IF v_actor IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
    END IF;
    IF v_actor <> v_room.host_user_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
    END IF;
    v_is_host := true;
    SELECT id INTO v_self_participant_id
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id
      AND user_id = v_actor
      AND removed_at IS NULL
    FOR UPDATE;
  ELSE
    v_member_digest := extensions.digest(
      convert_to(p_member_token, 'UTF8'),
      'sha256'
    );
    SELECT m.participant_id INTO v_self_participant_id
    FROM guest_credentials.assignment_room_members m
    JOIN public.assignment_room_participants p
      ON p.room_id = m.room_id AND p.id = m.participant_id
    WHERE m.room_id = p_room_id
      AND m.token_digest = v_member_digest
      AND m.revoked_at IS NULL
      AND m.expires_at > clock_timestamp()
      AND p.removed_at IS NULL
    FOR UPDATE OF m, p;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;
  END IF;

  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;
  IF v_room.status = 'finalized'
     OR (v_room.status = 'closed' AND NOT v_is_host)
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;
  IF NOT v_is_host AND p_participant_id <> v_self_participant_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  SELECT * INTO v_item
  FROM public.assignment_room_items
  WHERE room_id = p_room_id AND id = p_item_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'item_unavailable';
  END IF;

  SELECT * INTO v_target
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id
    AND id = p_participant_id
    AND removed_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  SELECT ticks INTO v_current_ticks
  FROM public.assignment_room_claims
  WHERE room_id = p_room_id
    AND item_id = p_item_id
    AND participant_id = p_participant_id
  FOR UPDATE;
  v_current_ticks := COALESCE(v_current_ticks, 0);
  IF v_current_ticks = p_ticks THEN
    RETURN public.assignment_room_view(
      p_room_id,
      v_self_participant_id,
      v_is_host
    );
  END IF;
  IF v_item.revision <> p_expected_item_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  SELECT COALESCE(sum(c.ticks), 0) INTO v_other_ticks
  FROM public.assignment_room_claims c
  JOIN public.assignment_room_participants p
    ON p.room_id = c.room_id AND p.id = c.participant_id
  WHERE c.room_id = p_room_id
    AND c.item_id = p_item_id
    AND c.participant_id <> p_participant_id
    AND p.removed_at IS NULL;
  v_capacity := v_item.quantity_milliunits::bigint * 120;
  IF v_other_ticks + p_ticks > v_capacity THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'item_unavailable';
  END IF;

  IF p_ticks = 0 THEN
    DELETE FROM public.assignment_room_claims
    WHERE room_id = p_room_id
      AND item_id = p_item_id
      AND participant_id = p_participant_id;
  ELSE
    INSERT INTO public.assignment_room_claims (
      room_id, item_id, participant_id, ticks
    ) VALUES (
      p_room_id, p_item_id, p_participant_id, p_ticks
    )
    ON CONFLICT (room_id, item_id, participant_id) DO UPDATE
    SET ticks = EXCLUDED.ticks;
  END IF;

  UPDATE public.assignment_room_items
  SET revision = revision + 1
  WHERE room_id = p_room_id AND id = p_item_id;
  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;
  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN public.assignment_room_view(
    p_room_id,
    v_self_participant_id,
    v_is_host
  );
END;
$_$;


ALTER FUNCTION "public"."set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint) OWNER TO "postgres";

--
-- Name: FUNCTION "set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint) TO "service_role";
GRANT ALL ON FUNCTION "public"."set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint) TO "anon";
GRANT ALL ON FUNCTION "public"."set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint) TO "authenticated";


--
-- Name: set_assignment_room_item_claims("uuid", "uuid", bigint, "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."set_assignment_room_item_claims"("p_room_id" "uuid", "p_item_id" "uuid", "p_expected_item_revision" bigint, "p_claims" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := auth.uid();
  v_room public.assignment_rooms%ROWTYPE;
  v_item public.assignment_room_items%ROWTYPE;
  v_host_participant_id uuid;
  v_entry jsonb;
  v_index integer;
  v_participant_id uuid;
  v_ticks numeric;
  v_participant_ids uuid[] := ARRAY[]::uuid[];
  v_new_ticks bigint[] := ARRAY[]::bigint[];
  v_current_ticks bigint;
  v_changed boolean := false;
  v_total_ticks bigint;
  v_capacity bigint;
BEGIN
  IF p_room_id IS NULL OR p_item_id IS NULL
     OR p_expected_item_revision IS NULL OR p_expected_item_revision < 1
     OR p_claims IS NULL OR jsonb_typeof(p_claims) <> 'array'
     OR jsonb_array_length(p_claims) NOT BETWEEN 1 AND 50
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  FOR v_index IN 0..jsonb_array_length(p_claims) - 1 LOOP
    v_entry := p_claims -> v_index;
    IF jsonb_typeof(v_entry) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_entry -> 'participantId') IS DISTINCT FROM 'string'
       OR COALESCE(v_entry ->> 'participantId', '')
          !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR jsonb_typeof(v_entry -> 'ticks') IS DISTINCT FROM 'number'
       OR COALESCE(v_entry ->> 'ticks', '') !~ '^[0-9]+$'
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_ticks := (v_entry ->> 'ticks')::numeric;
    IF v_ticks > 119999999880 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_participant_id := (v_entry ->> 'participantId')::uuid;
    IF v_participant_id = ANY (v_participant_ids) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    v_participant_ids := array_append(v_participant_ids, v_participant_id);
    v_new_ticks := array_append(v_new_ticks, v_ticks::bigint);
  END LOOP;

  IF v_actor IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND OR v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;

  SELECT id INTO v_host_participant_id
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id
    AND user_id = v_actor
    AND removed_at IS NULL
  FOR UPDATE;

  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;
  IF v_room.status = 'finalized' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;

  SELECT * INTO v_item
  FROM public.assignment_room_items
  WHERE room_id = p_room_id AND id = p_item_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'item_unavailable';
  END IF;

  PERFORM 1
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id
    AND id = ANY (v_participant_ids)
    AND removed_at IS NULL
  ORDER BY id
  FOR UPDATE;
  IF (
    SELECT count(*)
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id
      AND id = ANY (v_participant_ids)
      AND removed_at IS NULL
  ) <> cardinality(v_participant_ids)
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  PERFORM 1
  FROM public.assignment_room_claims
  WHERE room_id = p_room_id AND item_id = p_item_id
  FOR UPDATE;

  FOR v_index IN 1..cardinality(v_participant_ids) LOOP
    SELECT ticks INTO v_current_ticks
    FROM public.assignment_room_claims
    WHERE room_id = p_room_id
      AND item_id = p_item_id
      AND participant_id = v_participant_ids[v_index];
    IF COALESCE(v_current_ticks, 0) <> v_new_ticks[v_index] THEN
      v_changed := true;
    END IF;
  END LOOP;
  IF NOT v_changed THEN
    RETURN public.assignment_room_view(
      p_room_id,
      v_host_participant_id,
      true
    );
  END IF;

  IF v_item.revision <> p_expected_item_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  SELECT COALESCE(sum(
    CASE
      WHEN p.id = ANY (v_participant_ids)
        THEN v_new_ticks[array_position(v_participant_ids, p.id)]
      ELSE COALESCE(c.ticks, 0)
    END
  ), 0)
  INTO v_total_ticks
  FROM public.assignment_room_participants p
  LEFT JOIN public.assignment_room_claims c
    ON c.room_id = p.room_id
   AND c.item_id = p_item_id
   AND c.participant_id = p.id
  WHERE p.room_id = p_room_id
    AND p.removed_at IS NULL;

  v_capacity := v_item.quantity_milliunits::bigint * 120;
  IF v_total_ticks > v_capacity THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'item_unavailable';
  END IF;

  FOR v_index IN 1..cardinality(v_participant_ids) LOOP
    IF v_new_ticks[v_index] = 0 THEN
      DELETE FROM public.assignment_room_claims
      WHERE room_id = p_room_id
        AND item_id = p_item_id
        AND participant_id = v_participant_ids[v_index];
    ELSE
      INSERT INTO public.assignment_room_claims (
        room_id, item_id, participant_id, ticks
      ) VALUES (
        p_room_id, p_item_id, v_participant_ids[v_index], v_new_ticks[v_index]
      )
      ON CONFLICT (room_id, item_id, participant_id) DO UPDATE
      SET ticks = EXCLUDED.ticks;
    END IF;
  END LOOP;

  UPDATE public.assignment_room_items
  SET revision = revision + 1
  WHERE room_id = p_room_id AND id = p_item_id;
  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;

  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN public.assignment_room_view(
    p_room_id,
    v_host_participant_id,
    true
  );
END;
$_$;


ALTER FUNCTION "public"."set_assignment_room_item_claims"("p_room_id" "uuid", "p_item_id" "uuid", "p_expected_item_revision" bigint, "p_claims" "jsonb") OWNER TO "postgres";

--
-- Name: FUNCTION "set_assignment_room_item_claims"("p_room_id" "uuid", "p_item_id" "uuid", "p_expected_item_revision" bigint, "p_claims" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."set_assignment_room_item_claims"("p_room_id" "uuid", "p_item_id" "uuid", "p_expected_item_revision" bigint, "p_claims" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_assignment_room_item_claims"("p_room_id" "uuid", "p_item_id" "uuid", "p_expected_item_revision" bigint, "p_claims" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."set_assignment_room_item_claims"("p_room_id" "uuid", "p_item_id" "uuid", "p_expected_item_revision" bigint, "p_claims" "jsonb") TO "authenticated";


--
-- Name: assignment_room_items assignment_room_items_immutable; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER "assignment_room_items_immutable" BEFORE UPDATE ON "public"."assignment_room_items" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_assignment_room_immutability"();


--
-- Name: assignment_room_participants assignment_room_participants_immutable; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER "assignment_room_participants_immutable" BEFORE UPDATE ON "public"."assignment_room_participants" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_assignment_room_immutability"();


--
-- Name: assignment_rooms assignment_rooms_immutable; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER "assignment_rooms_immutable" BEFORE UPDATE ON "public"."assignment_rooms" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_assignment_room_immutability"();

COMMIT;
