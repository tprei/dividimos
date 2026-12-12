-- Initial schema of the end-to-end encrypted ledger: expenses, settlements, membership facts and group events.

BEGIN;

SET LOCAL check_function_bodies = false;

SELECT pg_catalog.set_config('search_path', '', true);

--
-- Name: group_events; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."group_events" (
    "id" bigint NOT NULL,
    "group_id" "uuid" NOT NULL,
    "actor_id" "uuid",
    "kind" "public"."event_kind" NOT NULL,
    "subject_user_id" "uuid",
    "payload" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "notified_at" timestamp with time zone,
    "ledger_expense_id" "uuid",
    "ledger_settlement_id" "uuid",
    "ledger_seq" bigint
);


ALTER TABLE "public"."group_events" OWNER TO "postgres";

--
-- Name: group_events_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_events" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."group_events_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: group_events group_events_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_events"
    ADD CONSTRAINT "group_events_pkey" PRIMARY KEY ("id");


--
-- Name: group_events_group_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "group_events_group_idx" ON "public"."group_events" USING "btree" ("group_id", "id" DESC);


--
-- Name: group_events_ledger_expense_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "group_events_ledger_expense_idx" ON "public"."group_events" USING "btree" ("ledger_expense_id") WHERE ("ledger_expense_id" IS NOT NULL);


--
-- Name: group_events_ledger_settlement_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "group_events_ledger_settlement_idx" ON "public"."group_events" USING "btree" ("ledger_settlement_id") WHERE ("ledger_settlement_id" IS NOT NULL);


--
-- Name: group_events_room_opened_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "group_events_room_opened_idx" ON "public"."group_events" USING "btree" ("group_id", (("payload" ->> 'roomId'::"text"))) WHERE ("kind" = 'assignment_room_opened'::"public"."event_kind");


--
-- Name: group_events; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_events" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "group_events"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_events" TO "service_role";


--
-- Name: SEQUENCE "group_events_id_seq"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON SEQUENCE "public"."group_events_id_seq" TO "service_role";


--
-- Name: ledger_expense_versions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."ledger_expense_versions" (
    "expense_id" "uuid" NOT NULL,
    "version_no" integer NOT NULL,
    "group_id" "uuid" NOT NULL,
    "seq" bigint NOT NULL,
    "author_id" "uuid" NOT NULL,
    "author_generation" integer NOT NULL,
    "epoch" integer NOT NULL,
    "schema_version" smallint NOT NULL,
    "lifecycle" "public"."expense_status" NOT NULL,
    "participant_user_ids" "uuid"[] NOT NULL,
    "money_ct" "bytea" NOT NULL,
    "content_ct" "bytea" NOT NULL,
    "content_hash" "bytea" GENERATED ALWAYS AS ("extensions"."digest"("content_ct", 'sha256'::"text")) STORED,
    "prev_hash" "bytea" NOT NULL,
    "signature" "bytea" NOT NULL,
    "version_hash" "bytea" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "guest_ids" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "room_bill_ct" "bytea",
    CONSTRAINT "ledger_expense_versions_author_generation_check" CHECK (("author_generation" >= 1)),
    CONSTRAINT "ledger_expense_versions_content_ct_check" CHECK ((("octet_length"("content_ct") >= 1) AND ("octet_length"("content_ct") <= 65536))),
    CONSTRAINT "ledger_expense_versions_content_hash_check" CHECK (("octet_length"("content_hash") = 32)),
    CONSTRAINT "ledger_expense_versions_epoch_check" CHECK (("epoch" >= 1)),
    CONSTRAINT "ledger_expense_versions_money_ct_check" CHECK ((("octet_length"("money_ct") >= 1) AND ("octet_length"("money_ct") <= 4096))),
    CONSTRAINT "ledger_expense_versions_participant_count" CHECK ((("cardinality"("participant_user_ids") + "cardinality"("guest_ids")) <= 50)),
    CONSTRAINT "ledger_expense_versions_participant_user_ids_check" CHECK ((("cardinality"("participant_user_ids") >= 1) AND ("cardinality"("participant_user_ids") <= 50))),
    CONSTRAINT "ledger_expense_versions_prev_hash_check" CHECK (("octet_length"("prev_hash") = 32)),
    CONSTRAINT "ledger_expense_versions_room_bill_bounds" CHECK ((("room_bill_ct" IS NULL) OR (("octet_length"("room_bill_ct") >= 1) AND ("octet_length"("room_bill_ct") <= 65536)))),
    CONSTRAINT "ledger_expense_versions_seq_check" CHECK (("seq" >= 1)),
    CONSTRAINT "ledger_expense_versions_signature_check" CHECK (("octet_length"("signature") = 64)),
    CONSTRAINT "ledger_expense_versions_version_hash_check" CHECK (("octet_length"("version_hash") = 32)),
    CONSTRAINT "ledger_expense_versions_version_no_check" CHECK (("version_no" >= 1))
);


ALTER TABLE "public"."ledger_expense_versions" OWNER TO "postgres";

--
-- Name: ledger_expense_versions ledger_expense_versions_group_id_seq_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_expense_versions"
    ADD CONSTRAINT "ledger_expense_versions_group_id_seq_key" UNIQUE ("group_id", "seq");


--
-- Name: ledger_expense_versions ledger_expense_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_expense_versions"
    ADD CONSTRAINT "ledger_expense_versions_pkey" PRIMARY KEY ("expense_id", "version_no");


--
-- Name: ledger_expense_versions_group_author_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_expense_versions_group_author_idx" ON "public"."ledger_expense_versions" USING "btree" ("group_id", "author_id");


--
-- Name: ledger_expense_versions_participants_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_expense_versions_participants_idx" ON "public"."ledger_expense_versions" USING "gin" ("participant_user_ids");


--
-- Name: ledger_expense_versions; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."ledger_expense_versions" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "ledger_expense_versions"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."ledger_expense_versions" TO "service_role";


--
-- Name: ledger_expenses; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."ledger_expenses" (
    "id" "uuid" NOT NULL,
    "client_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "creator_id" "uuid" NOT NULL,
    "status" "public"."expense_status" NOT NULL,
    "current_version_no" integer NOT NULL,
    "receipt_digest" "bytea",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone,
    CONSTRAINT "ledger_expenses_current_version_no_check" CHECK (("current_version_no" >= 1)),
    CONSTRAINT "ledger_expenses_deleted_matches_status" CHECK ((("status" = 'deleted'::"public"."expense_status") = ("deleted_at" IS NOT NULL))),
    CONSTRAINT "ledger_expenses_receipt_digest_check" CHECK ((("receipt_digest" IS NULL) OR ("octet_length"("receipt_digest") = 32)))
);


ALTER TABLE "public"."ledger_expenses" OWNER TO "postgres";

--
-- Name: ledger_expenses ledger_expenses_client_id_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_expenses"
    ADD CONSTRAINT "ledger_expenses_client_id_key" UNIQUE ("client_id");


--
-- Name: ledger_expenses ledger_expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_expenses"
    ADD CONSTRAINT "ledger_expenses_pkey" PRIMARY KEY ("id");


--
-- Name: ledger_expenses_creator_contents_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_expenses_creator_contents_idx" ON "public"."ledger_expenses" USING "btree" ("creator_id", "created_at" DESC, "id" DESC);


--
-- Name: ledger_expenses_creator_receipt_active_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "ledger_expenses_creator_receipt_active_idx" ON "public"."ledger_expenses" USING "btree" ("creator_id", "receipt_digest") WHERE (("status" = 'active'::"public"."expense_status") AND ("receipt_digest" IS NOT NULL));


--
-- Name: ledger_expenses_group_contents_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_expenses_group_contents_idx" ON "public"."ledger_expenses" USING "btree" ("group_id", "created_at" DESC, "id" DESC);


--
-- Name: ledger_expenses; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."ledger_expenses" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "ledger_expenses"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."ledger_expenses" TO "service_role";


--
-- Name: ledger_membership_facts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."ledger_membership_facts" (
    "group_id" "uuid" NOT NULL,
    "seq" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "change" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "ledger_membership_facts_change_check" CHECK (("change" = ANY (ARRAY['invited'::"text", 'accepted'::"text", 'departed'::"text"]))),
    CONSTRAINT "ledger_membership_facts_seq_check" CHECK (("seq" >= 1))
);


ALTER TABLE "public"."ledger_membership_facts" OWNER TO "postgres";

--
-- Name: ledger_membership_facts ledger_membership_facts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_membership_facts"
    ADD CONSTRAINT "ledger_membership_facts_pkey" PRIMARY KEY ("group_id", "seq");


--
-- Name: ledger_membership_facts; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."ledger_membership_facts" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "ledger_membership_facts"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."ledger_membership_facts" TO "service_role";


--
-- Name: ledger_settlements; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."ledger_settlements" (
    "id" "uuid" NOT NULL,
    "operation_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "seq" bigint NOT NULL,
    "from_kind" "public"."participant_kind" NOT NULL,
    "from_id" "uuid" NOT NULL,
    "to_user_id" "uuid" NOT NULL,
    "author_id" "uuid" NOT NULL,
    "author_generation" integer NOT NULL,
    "epoch" integer NOT NULL,
    "schema_version" smallint NOT NULL,
    "money_ct" "bytea" NOT NULL,
    "signature" "bytea" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "void_seq" bigint,
    "void_author_id" "uuid",
    "void_author_generation" integer,
    "void_signature" "bytea",
    "voided_at" timestamp with time zone,
    "allow_overpay" boolean NOT NULL,
    CONSTRAINT "ledger_settlements_author_generation_check" CHECK (("author_generation" >= 1)),
    CONSTRAINT "ledger_settlements_epoch_check" CHECK (("epoch" >= 1)),
    CONSTRAINT "ledger_settlements_money_ct_check" CHECK ((("octet_length"("money_ct") >= 1) AND ("octet_length"("money_ct") <= 1024))),
    CONSTRAINT "ledger_settlements_not_self" CHECK (("from_id" <> "to_user_id")),
    CONSTRAINT "ledger_settlements_seq_check" CHECK (("seq" >= 1)),
    CONSTRAINT "ledger_settlements_signature_check" CHECK (("octet_length"("signature") = 64)),
    CONSTRAINT "ledger_settlements_void_author_generation_check" CHECK ((("void_author_generation" IS NULL) OR ("void_author_generation" >= 1))),
    CONSTRAINT "ledger_settlements_void_complete" CHECK (((("void_seq" IS NULL) AND ("void_author_id" IS NULL) AND ("void_author_generation" IS NULL) AND ("void_signature" IS NULL) AND ("voided_at" IS NULL)) OR (("void_seq" IS NOT NULL) AND ("void_author_id" IS NOT NULL) AND ("void_author_generation" IS NOT NULL) AND ("void_signature" IS NOT NULL) AND ("voided_at" IS NOT NULL)))),
    CONSTRAINT "ledger_settlements_void_seq_check" CHECK ((("void_seq" IS NULL) OR ("void_seq" >= 1))),
    CONSTRAINT "ledger_settlements_void_signature_check" CHECK ((("void_signature" IS NULL) OR ("octet_length"("void_signature") = 64)))
);


ALTER TABLE "public"."ledger_settlements" OWNER TO "postgres";

--
-- Name: ledger_settlements ledger_settlements_group_id_seq_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_settlements"
    ADD CONSTRAINT "ledger_settlements_group_id_seq_key" UNIQUE ("group_id", "seq");


--
-- Name: ledger_settlements ledger_settlements_group_id_void_seq_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_settlements"
    ADD CONSTRAINT "ledger_settlements_group_id_void_seq_key" UNIQUE ("group_id", "void_seq");


--
-- Name: ledger_settlements ledger_settlements_operation_id_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_settlements"
    ADD CONSTRAINT "ledger_settlements_operation_id_key" UNIQUE ("operation_id");


--
-- Name: ledger_settlements ledger_settlements_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_settlements"
    ADD CONSTRAINT "ledger_settlements_pkey" PRIMARY KEY ("id");


--
-- Name: ledger_settlements_group_author_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_settlements_group_author_idx" ON "public"."ledger_settlements" USING "btree" ("group_id", "author_id");


--
-- Name: ledger_settlements_group_void_author_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_settlements_group_void_author_idx" ON "public"."ledger_settlements" USING "btree" ("group_id", "void_author_id") WHERE ("void_author_id" IS NOT NULL);


--
-- Name: ledger_settlements; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."ledger_settlements" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "ledger_settlements"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."ledger_settlements" TO "service_role";


--
-- Name: group_events group_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_events"
    ADD CONSTRAINT "group_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id");


--
-- Name: group_events group_events_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_events"
    ADD CONSTRAINT "group_events_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: group_events group_events_ledger_expense_fk; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_events"
    ADD CONSTRAINT "group_events_ledger_expense_fk" FOREIGN KEY ("ledger_expense_id") REFERENCES "public"."ledger_expenses"("id") ON DELETE SET NULL;


--
-- Name: group_events group_events_ledger_settlement_fk; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_events"
    ADD CONSTRAINT "group_events_ledger_settlement_fk" FOREIGN KEY ("ledger_settlement_id") REFERENCES "public"."ledger_settlements"("id") ON DELETE SET NULL;


--
-- Name: group_events group_events_subject_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_events"
    ADD CONSTRAINT "group_events_subject_user_id_fkey" FOREIGN KEY ("subject_user_id") REFERENCES "public"."users"("id");


--
-- Name: ledger_expense_versions ledger_expense_versions_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_expense_versions"
    ADD CONSTRAINT "ledger_expense_versions_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id");


--
-- Name: ledger_expense_versions ledger_expense_versions_expense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_expense_versions"
    ADD CONSTRAINT "ledger_expense_versions_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "public"."ledger_expenses"("id") ON DELETE CASCADE;


--
-- Name: ledger_expense_versions ledger_expense_versions_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_expense_versions"
    ADD CONSTRAINT "ledger_expense_versions_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: ledger_expenses ledger_expenses_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_expenses"
    ADD CONSTRAINT "ledger_expenses_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "public"."users"("id");


--
-- Name: ledger_expenses ledger_expenses_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_expenses"
    ADD CONSTRAINT "ledger_expenses_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: ledger_membership_facts ledger_membership_facts_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_membership_facts"
    ADD CONSTRAINT "ledger_membership_facts_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: ledger_settlements ledger_settlements_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_settlements"
    ADD CONSTRAINT "ledger_settlements_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id");


--
-- Name: ledger_settlements ledger_settlements_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_settlements"
    ADD CONSTRAINT "ledger_settlements_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: ledger_settlements ledger_settlements_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_settlements"
    ADD CONSTRAINT "ledger_settlements_to_user_id_fkey" FOREIGN KEY ("to_user_id") REFERENCES "public"."users"("id");


--
-- Name: ledger_settlements ledger_settlements_void_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_settlements"
    ADD CONSTRAINT "ledger_settlements_void_author_id_fkey" FOREIGN KEY ("void_author_id") REFERENCES "public"."users"("id");


--
-- Name: append_expense_version("uuid", "uuid", integer, integer, integer, smallint, "public"."expense_status", "uuid"[], "bytea", "bytea", "bytea", "bytea", "bytea", "uuid"[], "uuid", integer, "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."append_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid" DEFAULT NULL::"uuid", "p_expected_version_no" integer DEFAULT NULL::integer, "p_receipt_digest" "bytea" DEFAULT NULL::"bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  RETURN public.append_ledger_expense_version(
    p_group_id, p_expense_id, p_version_no, p_epoch, p_author_generation, p_schema_version,
    p_lifecycle, p_participant_user_ids, p_money_ct, p_content_ct, p_prev_hash, p_signature,
    p_version_hash, p_guest_ids, p_client_id, p_expected_version_no, p_receipt_digest, NULL, NULL
  );
END;
$$;


ALTER FUNCTION "public"."append_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "append_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."append_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea") TO "authenticated";


--
-- Name: append_ledger_expense_version("uuid", "uuid", integer, integer, integer, smallint, "public"."expense_status", "uuid"[], "bytea", "bytea", "bytea", "bytea", "bytea", "uuid"[], "uuid", integer, "bytea", "uuid", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."append_ledger_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid" DEFAULT NULL::"uuid", "p_expected_version_no" integer DEFAULT NULL::integer, "p_receipt_digest" "bytea" DEFAULT NULL::"bytea", "p_assignment_room_id" "uuid" DEFAULT NULL::"uuid", "p_room_bill_ct" "bytea" DEFAULT NULL::"bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_rotation_required timestamptz;
  v_current_epoch integer;
  v_expense_id uuid;
  v_expense_status public.expense_status;
  v_expense_group uuid;
  v_expense_creator uuid;
  v_expense_receipt_digest bytea;
  v_current_version_no integer;
  v_replay_author uuid;
  v_replay_version_hash bytea;
  v_prev_participants uuid[];
  v_prev_lifecycle public.expense_status;
  v_restoring boolean;
  v_seq bigint;
  v_event_kind public.event_kind;
  v_event_id bigint;
  v_participant uuid;
  v_guest_id uuid;
  v_constraint text;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_expense_id IS NULL
     OR p_version_no IS NULL OR p_epoch IS NULL OR p_author_generation IS NULL
     OR p_schema_version IS NULL OR p_lifecycle IS NULL
     OR p_participant_user_ids IS NULL OR p_money_ct IS NULL OR p_content_ct IS NULL
     OR p_prev_hash IS NULL OR p_signature IS NULL OR p_version_hash IS NULL
     OR p_guest_ids IS NULL
     OR (p_version_no = 1 AND p_client_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_version_no = 1 THEN
    IF p_receipt_digest IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(
        hashtextextended(v_actor::text || ':' || encode(p_receipt_digest, 'hex'), 0)
      );
    END IF;
  ELSE
    SELECT creator_id, receipt_digest
      INTO v_expense_creator, v_expense_receipt_digest
    FROM public.ledger_expenses WHERE id = p_expense_id;
    IF p_lifecycle = 'active' AND v_expense_receipt_digest IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(
        hashtextextended(v_expense_creator::text || ':' || encode(v_expense_receipt_digest, 'hex'), 0)
      );
    END IF;
  END IF;
  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  -- A room id is reserved for its own room's version 1, and every later
  -- version of a room-bound expense arrives only through the room path.
  IF p_assignment_room_id IS NULL THEN
    IF p_room_bill_ct IS NOT NULL OR EXISTS (
      SELECT 1 FROM public.assignment_rooms r
      WHERE (p_version_no = 1 AND r.id IN (p_client_id, p_expense_id))
         OR (p_version_no <> 1 AND r.ledger_expense_id = p_expense_id)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  ELSIF p_receipt_digest IS NOT NULL
     OR p_room_bill_ct IS NULL
     OR octet_length(p_room_bill_ct) NOT BETWEEN 1 AND 65536
     OR NOT EXISTS (
       SELECT 1 FROM public.assignment_rooms r
       WHERE r.id = p_assignment_room_id
         AND CASE WHEN p_version_no = 1
               THEN r.ledger_expense_id IS NULL AND p_expense_id = r.id AND p_client_id = r.id
               ELSE r.ledger_expense_id = p_expense_id
             END
     ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_version_no = 1 THEN
    SELECT e.id, e.group_id, e.status, ev.author_id, ev.seq
      INTO v_expense_id, v_expense_group, v_expense_status, v_replay_author, v_seq
    FROM public.ledger_expenses e
    JOIN public.ledger_expense_versions ev ON ev.expense_id = e.id AND ev.version_no = 1
    WHERE e.client_id = p_client_id;
    IF FOUND THEN
      IF v_expense_id <> p_expense_id OR v_expense_group <> p_group_id OR v_replay_author <> v_actor THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      IF v_expense_status = 'deleted' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'expense_deleted';
      END IF;
      RETURN jsonb_build_object('expenseId', p_expense_id, 'versionNo', 1, 'ledgerVersion', v_seq, 'eventId', NULL);
    END IF;
  ELSE
    SELECT group_id, creator_id, current_version_no, receipt_digest
      INTO v_expense_group, v_expense_creator, v_current_version_no, v_expense_receipt_digest
    FROM public.ledger_expenses WHERE id = p_expense_id;
    IF v_expense_group IS NULL OR v_expense_group <> p_group_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'expense_not_found';
    END IF;

    SELECT author_id, version_hash, seq
      INTO v_replay_author, v_replay_version_hash, v_seq
    FROM public.ledger_expense_versions
    WHERE expense_id = p_expense_id AND version_no = p_version_no;
    IF v_replay_version_hash IS NOT NULL THEN
      IF v_replay_author = v_actor AND v_replay_version_hash = p_version_hash THEN
        RETURN jsonb_build_object(
          'expenseId', p_expense_id,
          'versionNo', p_version_no,
          'ledgerVersion', v_seq,
          'eventId', NULL
        );
      END IF;
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
    END IF;
  END IF;

  -- A closed DM keeps its facts replayable; only new writes stop here.
  PERFORM public.assert_dm_open(p_group_id);

  SELECT rotation_required_at, current_epoch
    INTO v_rotation_required, v_current_epoch
  FROM public.groups WHERE id = p_group_id;
  IF v_rotation_required IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;
  IF v_current_epoch IS NULL OR v_current_epoch <> p_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_author_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;
  IF p_schema_version <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unsupported_schema';
  END IF;

  IF octet_length(p_money_ct) NOT BETWEEN 1 AND 4096
     OR octet_length(p_content_ct) NOT BETWEEN 1 AND 65536
     OR octet_length(p_prev_hash) <> 32
     OR octet_length(p_signature) <> 64
     OR octet_length(p_version_hash) <> 32
     OR (p_receipt_digest IS NOT NULL AND octet_length(p_receipt_digest) <> 32) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF cardinality(p_participant_user_ids) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF p_participant_user_ids IS DISTINCT FROM (
    SELECT array_agg(x ORDER BY x)
    FROM (SELECT DISTINCT unnest(p_participant_user_ids) AS x) sorted
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF cardinality(p_participant_user_ids) + cardinality(p_guest_ids) > 50
     OR p_guest_ids IS DISTINCT FROM ARRAY(SELECT DISTINCT id FROM unnest(p_guest_ids) AS g(id) ORDER BY id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_prev_participants := '{}'::uuid[];
  v_prev_lifecycle := 'active';
  IF p_version_no <> 1 THEN
    IF p_expected_version_no IS DISTINCT FROM v_current_version_no
       OR p_version_no::bigint <> v_current_version_no::bigint + 1 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
    END IF;
    SELECT participant_user_ids, lifecycle INTO v_prev_participants, v_prev_lifecycle
    FROM public.ledger_expense_versions
    WHERE expense_id = p_expense_id AND version_no = v_current_version_no;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
    END IF;

    -- The recorded head may be invalid. Only clients can identify the last valid parties.
    IF v_actor <> v_expense_creator AND NOT EXISTS (
      SELECT 1 FROM public.ledger_expense_versions ev
      WHERE ev.expense_id = p_expense_id AND v_actor = ANY (ev.participant_user_ids)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_expense_party';
    END IF;
  END IF;

  v_restoring := p_lifecycle = 'active' AND v_prev_lifecycle = 'deleted';
  IF EXISTS (
    SELECT 1 FROM unnest(p_participant_user_ids) AS u(id)
    WHERE u.id IS NULL OR (
      (v_restoring OR NOT (u.id = ANY (v_prev_participants)))
      AND NOT EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = p_group_id AND gm.user_id = u.id
          AND (gm.status = 'accepted' OR (gm.status = 'invited' AND NOT v_restoring))
      )
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'participant_not_member';
  END IF;
  FOREACH v_participant IN ARRAY p_participant_user_ids LOOP
    IF NOT (v_participant = ANY (v_prev_participants)) THEN
      PERFORM public.assert_user_contact_allowed(v_actor, v_participant);
    END IF;
  END LOOP;

  IF p_version_no = 1 THEN
    IF p_expected_version_no IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF p_lifecycle <> 'active' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF NOT (v_actor = ANY (p_participant_user_ids)) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'creator_not_participant';
    END IF;

    IF p_receipt_digest IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.ledger_expenses e
      WHERE e.creator_id = v_actor AND e.receipt_digest = p_receipt_digest AND e.status = 'active'
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'duplicate_receipt';
    END IF;

    BEGIN
      INSERT INTO public.ledger_expenses
        (id, client_id, group_id, creator_id, status, current_version_no, receipt_digest)
      VALUES
        (p_expense_id, p_client_id, p_group_id, v_actor, 'active', 1, p_receipt_digest);
    EXCEPTION
      WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
        IF v_constraint = 'ledger_expenses_creator_receipt_active_idx' THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'duplicate_receipt';
        END IF;
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END;
  ELSIF v_restoring AND v_expense_receipt_digest IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.ledger_expenses e
    WHERE e.creator_id = v_expense_creator
      AND e.receipt_digest = v_expense_receipt_digest
      AND e.status = 'active'
      AND e.id <> p_expense_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'duplicate_receipt';
  END IF;

  FOREACH v_guest_id IN ARRAY p_guest_ids LOOP
    IF v_guest_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF EXISTS (SELECT 1 FROM public.users WHERE id = v_guest_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    INSERT INTO public.ledger_guests (id, group_id, created_in_expense_id)
    VALUES (v_guest_id, p_group_id, p_expense_id)
    ON CONFLICT (id) DO NOTHING;
    IF NOT FOUND AND NOT EXISTS (
      SELECT 1 FROM public.ledger_guests g
      WHERE g.id = v_guest_id AND g.group_id = p_group_id AND g.created_in_expense_id = p_expense_id
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  END LOOP;

  v_seq := public.next_ledger_seq(p_group_id);

  INSERT INTO public.ledger_expense_versions
    (expense_id, version_no, group_id, seq, author_id, author_generation, epoch,
     schema_version, lifecycle, participant_user_ids, guest_ids, money_ct, content_ct,
     prev_hash, signature, version_hash, room_bill_ct)
  VALUES
    (p_expense_id, p_version_no, p_group_id, v_seq, v_actor, p_author_generation, p_epoch,
     p_schema_version, p_lifecycle, p_participant_user_ids, p_guest_ids, p_money_ct, p_content_ct,
     p_prev_hash, p_signature, p_version_hash, p_room_bill_ct);

  BEGIN
    UPDATE public.ledger_expenses
    SET current_version_no = p_version_no,
        status = p_lifecycle,
        deleted_at = CASE WHEN p_lifecycle = 'deleted' THEN now() ELSE NULL END
    WHERE id = p_expense_id;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_constraint = 'ledger_expenses_creator_receipt_active_idx' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'duplicate_receipt';
      END IF;
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  UPDATE public.groups
  SET financial_history_shared_at = now()
  WHERE id = p_group_id
    AND financial_history_shared_at IS NULL
    AND (
      (SELECT count(*) FROM public.group_members
       WHERE group_id = p_group_id AND status = 'accepted') > 1
      OR EXISTS (
        SELECT 1
        FROM unnest(p_participant_user_ids) AS u(id)
        JOIN public.group_members gm
          ON gm.group_id = p_group_id AND gm.user_id = u.id
        WHERE u.id <> v_actor AND gm.status IN ('invited', 'accepted')
      )
    );

  IF p_version_no = 1 THEN
    v_event_kind := 'expense_created';
  ELSIF p_lifecycle = 'deleted' THEN
    v_event_kind := 'expense_deleted';
  ELSIF v_prev_lifecycle = 'deleted' THEN
    v_event_kind := 'expense_restored';
  ELSE
    v_event_kind := 'expense_edited';
  END IF;

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_expense_id, ledger_seq, subject_user_id, payload)
  VALUES (p_group_id, v_actor, v_event_kind, p_expense_id, v_seq, NULL, '{}'::jsonb)
  RETURNING id INTO v_event_id;

  PERFORM public.broadcast_group(p_group_id, v_seq, v_event_id);

  RETURN jsonb_build_object(
    'expenseId', p_expense_id,
    'versionNo', p_version_no,
    'ledgerVersion', v_seq,
    'eventId', v_event_id
  );
END;
$$;


ALTER FUNCTION "public"."append_ledger_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea", "p_assignment_room_id" "uuid", "p_room_bill_ct" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "append_ledger_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea", "p_assignment_room_id" "uuid", "p_room_bill_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_ledger_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea", "p_assignment_room_id" "uuid", "p_room_bill_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_ledger_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea", "p_assignment_room_id" "uuid", "p_room_bill_ct" "bytea") TO "service_role";


--
-- Name: append_settlement("uuid", "uuid", "uuid", "public"."participant_kind", "uuid", "uuid", integer, integer, smallint, "bytea", "bytea", boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."append_settlement"("p_group_id" "uuid", "p_settlement_id" "uuid", "p_operation_id" "uuid", "p_from_kind" "public"."participant_kind", "p_from_id" "uuid", "p_to_user_id" "uuid", "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_money_ct" "bytea", "p_signature" "bytea", "p_allow_overpay" boolean) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_rotation_required timestamptz;
  v_current_epoch integer;
  v_existing public.ledger_settlements;
  v_guest_group uuid;
  v_seq bigint;
  v_event_id bigint;
  v_subject_user_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_settlement_id IS NULL OR p_operation_id IS NULL
     OR p_from_kind IS NULL OR p_from_id IS NULL OR p_to_user_id IS NULL
     OR p_epoch IS NULL OR p_author_generation IS NULL OR p_schema_version IS NULL
     OR p_money_ct IS NULL OR p_signature IS NULL OR p_allow_overpay IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT * INTO v_existing FROM public.ledger_settlements WHERE operation_id = p_operation_id;
  IF FOUND THEN
    IF v_existing.group_id <> p_group_id
       OR v_existing.from_kind <> p_from_kind OR v_existing.from_id <> p_from_id
       OR v_existing.to_user_id <> p_to_user_id
       OR v_existing.author_id <> v_actor
       OR v_existing.allow_overpay <> p_allow_overpay THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_existing.void_seq IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_voided';
    END IF;
    RETURN jsonb_build_object(
      'settlementId', v_existing.id,
      'ledgerVersion', v_existing.seq,
      'eventId', NULL
    );
  END IF;

  IF v_actor <> p_to_user_id
     AND NOT (p_from_kind = 'user' AND v_actor = p_from_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_party';
  END IF;

  -- A closed DM keeps its facts replayable; only new writes stop here.
  PERFORM public.assert_dm_open(p_group_id);

  IF p_from_kind = 'guest' THEN
    SELECT group_id INTO v_guest_group FROM public.ledger_guests WHERE id = p_from_id;
    IF v_guest_group IS NULL OR v_guest_group <> p_group_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.ledger_guests
      WHERE id = p_from_id AND claimed_by IS NOT NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_claimed';
    END IF;
    -- Receivable only while the creating expense's current version is active and lists the guest.
    IF NOT EXISTS (
      SELECT 1
      FROM public.ledger_guests g
      JOIN public.ledger_expenses e
        ON e.id = g.created_in_expense_id AND e.group_id = g.group_id
      JOIN public.ledger_expense_versions v
        ON v.expense_id = e.id AND v.version_no = e.current_version_no AND v.group_id = e.group_id
      WHERE g.id = p_from_id
        AND e.status = 'active'
        AND v.lifecycle = 'active'
        AND g.id = ANY (v.guest_ids)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'guest_not_receivable';
    END IF;
  END IF;

  IF p_from_id = p_to_user_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_from_kind = 'user' AND NOT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group_id AND user_id = p_from_id AND status = 'accepted'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'counterparty_not_member';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group_id AND user_id = p_to_user_id AND status = 'accepted'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'counterparty_not_member';
  END IF;

  IF p_from_kind = 'user' AND p_allow_overpay THEN
    PERFORM public.assert_user_contact_allowed(p_from_id, p_to_user_id);
  END IF;

  IF octet_length(p_money_ct) NOT BETWEEN 1 AND 1024
     OR octet_length(p_signature) <> 64 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT rotation_required_at, current_epoch
    INTO v_rotation_required, v_current_epoch
  FROM public.groups WHERE id = p_group_id;
  IF v_rotation_required IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;
  IF v_current_epoch IS NULL OR v_current_epoch <> p_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_author_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;
  IF p_schema_version <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unsupported_schema';
  END IF;

  v_seq := public.next_ledger_seq(p_group_id);

  BEGIN
    INSERT INTO public.ledger_settlements
      (id, operation_id, group_id, seq, from_kind, from_id, to_user_id,
       author_id, author_generation, epoch, schema_version, money_ct, signature, allow_overpay)
    VALUES
      (p_settlement_id, p_operation_id, p_group_id, v_seq, p_from_kind, p_from_id, p_to_user_id,
       v_actor, p_author_generation, p_epoch, p_schema_version, p_money_ct, p_signature, p_allow_overpay);
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  UPDATE public.groups
  SET financial_history_shared_at = now()
  WHERE id = p_group_id AND financial_history_shared_at IS NULL;

  v_subject_user_id := CASE
    WHEN p_from_kind = 'user' AND v_actor <> p_from_id THEN p_from_id
    ELSE NULL
  END;

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_settlement_id, ledger_seq, subject_user_id, payload)
  VALUES (p_group_id, v_actor, 'settlement_recorded', p_settlement_id, v_seq, v_subject_user_id, '{}'::jsonb)
  RETURNING id INTO v_event_id;

  PERFORM public.broadcast_group(p_group_id, v_seq, v_event_id);

  RETURN jsonb_build_object(
    'settlementId', p_settlement_id,
    'ledgerVersion', v_seq,
    'eventId', v_event_id
  );
END;
$$;


ALTER FUNCTION "public"."append_settlement"("p_group_id" "uuid", "p_settlement_id" "uuid", "p_operation_id" "uuid", "p_from_kind" "public"."participant_kind", "p_from_id" "uuid", "p_to_user_id" "uuid", "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_money_ct" "bytea", "p_signature" "bytea", "p_allow_overpay" boolean) OWNER TO "postgres";

--
-- Name: FUNCTION "append_settlement"("p_group_id" "uuid", "p_settlement_id" "uuid", "p_operation_id" "uuid", "p_from_kind" "public"."participant_kind", "p_from_id" "uuid", "p_to_user_id" "uuid", "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_money_ct" "bytea", "p_signature" "bytea", "p_allow_overpay" boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_settlement"("p_group_id" "uuid", "p_settlement_id" "uuid", "p_operation_id" "uuid", "p_from_kind" "public"."participant_kind", "p_from_id" "uuid", "p_to_user_id" "uuid", "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_money_ct" "bytea", "p_signature" "bytea", "p_allow_overpay" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_settlement"("p_group_id" "uuid", "p_settlement_id" "uuid", "p_operation_id" "uuid", "p_from_kind" "public"."participant_kind", "p_from_id" "uuid", "p_to_user_id" "uuid", "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_money_ct" "bytea", "p_signature" "bytea", "p_allow_overpay" boolean) TO "service_role";
GRANT ALL ON FUNCTION "public"."append_settlement"("p_group_id" "uuid", "p_settlement_id" "uuid", "p_operation_id" "uuid", "p_from_kind" "public"."participant_kind", "p_from_id" "uuid", "p_to_user_id" "uuid", "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_money_ct" "bytea", "p_signature" "bytea", "p_allow_overpay" boolean) TO "authenticated";


--
-- Name: append_settlement_void("uuid", integer, "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."append_settlement_void"("p_settlement_id" "uuid", "p_author_generation" integer, "p_signature" "bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_group_id uuid;
  v_settlement public.ledger_settlements;
  v_seq bigint;
  v_event_id bigint;
  v_subject_user_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_author_generation IS NULL OR p_signature IS NULL
     OR octet_length(p_signature) <> 64 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT group_id INTO v_group_id FROM public.ledger_settlements WHERE id = p_settlement_id;
  IF v_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_not_found';
  END IF;

  PERFORM public.lock_group(v_group_id);
  PERFORM public.assert_member(v_group_id, v_actor);

  SELECT * INTO v_settlement FROM public.ledger_settlements WHERE id = p_settlement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_not_found';
  END IF;

  IF NOT (
    (v_settlement.from_kind = 'user' AND v_settlement.from_id = v_actor)
    OR v_settlement.to_user_id = v_actor
    OR (v_settlement.from_kind = 'guest' AND EXISTS (
      SELECT 1 FROM public.ledger_guests g
      WHERE g.id = v_settlement.from_id AND g.claimed_by = v_actor
    ))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_party';
  END IF;

  IF v_settlement.void_seq IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_voided';
  END IF;

  -- A closed DM keeps its facts replayable; only new writes stop here.
  PERFORM public.assert_dm_open(v_group_id);

  IF EXISTS (
    SELECT 1 FROM public.groups WHERE id = v_group_id AND rotation_required_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_author_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  v_seq := public.next_ledger_seq(v_group_id);

  UPDATE public.ledger_settlements
  SET void_seq = v_seq,
      void_author_id = v_actor,
      void_author_generation = p_author_generation,
      void_signature = p_signature,
      voided_at = now()
  WHERE id = p_settlement_id;

  v_subject_user_id := CASE
    WHEN v_settlement.from_kind = 'user' AND v_settlement.from_id <> v_actor THEN v_settlement.from_id
    ELSE NULL
  END;

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_settlement_id, ledger_seq, subject_user_id, payload)
  VALUES (v_group_id, v_actor, 'settlement_voided', p_settlement_id, v_seq, v_subject_user_id, '{}'::jsonb)
  RETURNING id INTO v_event_id;

  PERFORM public.broadcast_group(v_group_id, v_seq, v_event_id);

  RETURN jsonb_build_object(
    'ledgerVersion', v_seq,
    'eventId', v_event_id
  );
END;
$$;


ALTER FUNCTION "public"."append_settlement_void"("p_settlement_id" "uuid", "p_author_generation" integer, "p_signature" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "append_settlement_void"("p_settlement_id" "uuid", "p_author_generation" integer, "p_signature" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_settlement_void"("p_settlement_id" "uuid", "p_author_generation" integer, "p_signature" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_settlement_void"("p_settlement_id" "uuid", "p_author_generation" integer, "p_signature" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."append_settlement_void"("p_settlement_id" "uuid", "p_author_generation" integer, "p_signature" "bytea") TO "authenticated";


--
-- Name: bootstrap_ledger(smallint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."bootstrap_ledger"("p_chat_version" smallint) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
BEGIN
  IF p_chat_version IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  RETURN jsonb_build_object(
    'me', public.ledger_me_json(v_viewer),
    'groups', COALESCE((
      SELECT jsonb_agg(meta ORDER BY (meta ->> 'lastActivityAt')::timestamptz DESC NULLS LAST, gm.group_id)
      FROM public.group_members gm
      CROSS JOIN LATERAL public.ledger_group_metadata_json(gm.group_id, v_viewer, p_chat_version) AS m(meta)
      WHERE gm.user_id = v_viewer AND gm.status IN ('invited', 'accepted')
    ), '[]'::jsonb),
    'serverTime', now()
  );
END;
$$;


ALTER FUNCTION "public"."bootstrap_ledger"("p_chat_version" smallint) OWNER TO "postgres";

--
-- Name: FUNCTION "bootstrap_ledger"("p_chat_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."bootstrap_ledger"("p_chat_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."bootstrap_ledger"("p_chat_version" smallint) TO "service_role";
GRANT ALL ON FUNCTION "public"."bootstrap_ledger"("p_chat_version" smallint) TO "authenticated";


--
-- Name: emit_ledger_event("uuid", "public"."event_kind", "uuid", "uuid", "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."emit_ledger_event"("p_group_id" "uuid", "p_kind" "public"."event_kind", "p_actor" "uuid", "p_subject_user_id" "uuid" DEFAULT NULL::"uuid", "p_payload" "jsonb" DEFAULT '{}'::"jsonb") RETURNS bigint
    LANGUAGE "sql"
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  INSERT INTO public.group_events (group_id, kind, actor_id, subject_user_id, payload)
  VALUES (p_group_id, p_kind, p_actor, p_subject_user_id, p_payload)
  RETURNING id;
$$;


ALTER FUNCTION "public"."emit_ledger_event"("p_group_id" "uuid", "p_kind" "public"."event_kind", "p_actor" "uuid", "p_subject_user_id" "uuid", "p_payload" "jsonb") OWNER TO "postgres";

--
-- Name: FUNCTION "emit_ledger_event"("p_group_id" "uuid", "p_kind" "public"."event_kind", "p_actor" "uuid", "p_subject_user_id" "uuid", "p_payload" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."emit_ledger_event"("p_group_id" "uuid", "p_kind" "public"."event_kind", "p_actor" "uuid", "p_subject_user_id" "uuid", "p_payload" "jsonb") FROM PUBLIC;


--
-- Name: get_expense_content_versions("uuid", "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_expense_content_versions"("p_group_id" "uuid", "p_versions" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_count integer;
  v_matches integer;
  v_rows jsonb;
BEGIN
  PERFORM public.assert_member(p_group_id, v_viewer);
  IF jsonb_typeof(p_versions) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_count := jsonb_array_length(p_versions);
  IF v_count > 50 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_versions) AS r(v)
    WHERE CASE WHEN jsonb_typeof(v) <> 'object' THEN true ELSE
      v - 'expenseId' - 'versionNo' <> '{}'::jsonb
      OR jsonb_typeof(v -> 'expenseId') IS DISTINCT FROM 'string'
      OR v ->> 'expenseId' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      OR jsonb_typeof(v -> 'versionNo') IS DISTINCT FROM 'number'
      OR v ->> 'versionNo' !~ '^[1-9][0-9]{0,9}$'
      OR (length(v ->> 'versionNo') = 10 AND (v ->> 'versionNo') COLLATE "C" > '2147483647')
    END
  ) OR (SELECT count(DISTINCT v) FROM jsonb_array_elements(p_versions) AS r(v)) <> v_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT count(*)::integer, COALESCE(jsonb_agg(jsonb_build_object(
    'expenseId', v.expense_id, 'versionNo', v.version_no, 'epoch', v.epoch,
    'contentCt', '\x' || encode(v.content_ct, 'hex'), 'createdAt', v.created_at
  ) ORDER BY r.ordinality), '[]'::jsonb)
  INTO v_matches, v_rows
  FROM jsonb_array_elements(p_versions) WITH ORDINALITY AS r(tuple, ordinality)
  JOIN public.ledger_expense_versions v
    ON v.expense_id = (r.tuple ->> 'expenseId')::uuid
    AND v.version_no = (r.tuple ->> 'versionNo')::integer
    AND v.group_id = p_group_id;
  IF v_matches <> v_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
  RETURN v_rows;
END;
$_$;


ALTER FUNCTION "public"."get_expense_content_versions"("p_group_id" "uuid", "p_versions" "jsonb") OWNER TO "postgres";

--
-- Name: FUNCTION "get_expense_content_versions"("p_group_id" "uuid", "p_versions" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_expense_content_versions"("p_group_id" "uuid", "p_versions" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_expense_content_versions"("p_group_id" "uuid", "p_versions" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_expense_content_versions"("p_group_id" "uuid", "p_versions" "jsonb") TO "authenticated";


--
-- Name: get_expense_contents("uuid", timestamp with time zone, "uuid", integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_expense_contents"("p_group_id" "uuid", "p_before_created_at" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_before_id" "uuid" DEFAULT NULL::"uuid", "p_limit" integer DEFAULT 30) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_limit integer;
  v_rows jsonb;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF (p_before_created_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  v_limit := COALESCE(p_limit, 30);
  IF v_limit < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_limit := least(v_limit, 30);

  SELECT COALESCE(jsonb_agg(page.row ORDER BY page.created_at DESC, page.expense_id DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT jsonb_build_object(
             'expenseId', e.id,
             'versionNo', v.version_no,
             'epoch', v.epoch,
             'contentCt', '\x' || encode(v.content_ct, 'hex'),
             'createdAt', e.created_at
           ) AS row,
           e.created_at,
           e.id AS expense_id
    FROM public.ledger_expenses e
    JOIN public.ledger_expense_versions v
      ON v.expense_id = e.id AND v.version_no = e.current_version_no
    WHERE e.group_id = p_group_id
      AND (p_before_created_at IS NULL OR (e.created_at, e.id) < (p_before_created_at, p_before_id))
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT v_limit
  ) page;

  RETURN v_rows;
END;
$$;


ALTER FUNCTION "public"."get_expense_contents"("p_group_id" "uuid", "p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) OWNER TO "postgres";

--
-- Name: FUNCTION "get_expense_contents"("p_group_id" "uuid", "p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_expense_contents"("p_group_id" "uuid", "p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_expense_contents"("p_group_id" "uuid", "p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_expense_contents"("p_group_id" "uuid", "p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) TO "authenticated";


--
-- Name: get_expense_history("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_expense_history"("p_expense_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_group_id uuid;
BEGIN
  v_actor := public.current_user_id();

  SELECT group_id INTO v_group_id FROM public.ledger_expenses WHERE id = p_expense_id;
  IF v_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
  PERFORM public.assert_member_or_invited(v_group_id, v_actor);

  RETURN (
    SELECT COALESCE(jsonb_agg(page.row ORDER BY page.version_no), '[]'::jsonb)
    FROM (
      SELECT jsonb_build_object(
               'expenseId', v.expense_id,
               'groupId', v.group_id,
               'seq', v.seq,
               'versionNo', v.version_no,
               'authorId', v.author_id,
               'authorGeneration', v.author_generation,
               'epoch', v.epoch,
               'schemaVersion', v.schema_version,
               'lifecycle', v.lifecycle::text,
               'participantUserIds', to_jsonb(v.participant_user_ids),
               'guestIds', to_jsonb(v.guest_ids),
               'moneyCt', '\x' || encode(v.money_ct, 'hex'),
               'contentCt', '\x' || encode(v.content_ct, 'hex'),
               'contentHash', '\x' || encode(v.content_hash, 'hex'),
               'prevHash', '\x' || encode(v.prev_hash, 'hex'),
               'signature', '\x' || encode(v.signature, 'hex'),
               'createdAt', v.created_at
             ) AS row,
             v.version_no
      FROM public.ledger_expense_versions v
      WHERE v.expense_id = p_expense_id
    ) page
  );
END;
$$;


ALTER FUNCTION "public"."get_expense_history"("p_expense_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "get_expense_history"("p_expense_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_expense_history"("p_expense_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_expense_history"("p_expense_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_expense_history"("p_expense_id" "uuid") TO "authenticated";


--
-- Name: get_group_ledger_metadata("uuid", smallint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_group_ledger_metadata"("p_group_id" "uuid", "p_chat_version" smallint) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
BEGIN
  IF p_chat_version IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM public.assert_member_or_invited(p_group_id, v_viewer);
  RETURN public.ledger_group_metadata_json(p_group_id, v_viewer, p_chat_version);
END;
$$;


ALTER FUNCTION "public"."get_group_ledger_metadata"("p_group_id" "uuid", "p_chat_version" smallint) OWNER TO "postgres";

--
-- Name: FUNCTION "get_group_ledger_metadata"("p_group_id" "uuid", "p_chat_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_group_ledger_metadata"("p_group_id" "uuid", "p_chat_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_group_ledger_metadata"("p_group_id" "uuid", "p_chat_version" smallint) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_group_ledger_metadata"("p_group_id" "uuid", "p_chat_version" smallint) TO "authenticated";


--
-- Name: get_ledger_activity(bigint, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_ledger_activity"("p_before_id" bigint, "p_limit" integer DEFAULT 50) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(public.ledger_event_json(page.id) ORDER BY page.id DESC)
    FROM (
      SELECT ev.id
      FROM public.group_events ev
      WHERE (p_before_id IS NULL OR ev.id < p_before_id)
        AND ev.kind <> 'assignment_room_opened'
        AND ev.group_id IN (
          SELECT gm.group_id FROM public.group_members gm
          WHERE gm.user_id = v_viewer AND gm.status = 'accepted'
        )
      ORDER BY ev.id DESC
      LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200))
    ) page
  ), '[]'::jsonb);
END;
$$;


ALTER FUNCTION "public"."get_ledger_activity"("p_before_id" bigint, "p_limit" integer) OWNER TO "postgres";

--
-- Name: FUNCTION "get_ledger_activity"("p_before_id" bigint, "p_limit" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_ledger_activity"("p_before_id" bigint, "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ledger_activity"("p_before_id" bigint, "p_limit" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_ledger_activity"("p_before_id" bigint, "p_limit" integer) TO "authenticated";


--
-- Name: get_ledger_expense_context("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_ledger_expense_context"("p_expense_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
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
  JOIN public.ledger_guests g ON g.id = ANY (v.guest_ids) AND g.created_in_expense_id = e.id
    AND g.group_id = e.group_id AND g.claimed_by IS NULL
  JOIN public.groups grp ON grp.id = e.group_id AND grp.rotation_required_at IS NULL
  JOIN guest_credentials.ledger_claim_tokens t ON t.guest_id = g.id AND t.expense_version_no = v.version_no
    AND t.keyring_epoch = grp.current_epoch AND t.revoked_at IS NULL AND t.sealed_keyring IS NOT NULL
    AND t.expires_at > statement_timestamp()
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


ALTER FUNCTION "public"."get_ledger_expense_context"("p_expense_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "get_ledger_expense_context"("p_expense_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_ledger_expense_context"("p_expense_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ledger_expense_context"("p_expense_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_ledger_expense_context"("p_expense_id" "uuid") TO "authenticated";


--
-- Name: get_ledger_settlement_group("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_ledger_settlement_group"("p_settlement_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_group_id uuid;
BEGIN
  SELECT s.group_id INTO v_group_id FROM public.ledger_settlements s WHERE s.id = p_settlement_id;
  PERFORM public.assert_member(v_group_id, v_viewer);
  RETURN jsonb_build_object('groupId', v_group_id);
END;
$$;


ALTER FUNCTION "public"."get_ledger_settlement_group"("p_settlement_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "get_ledger_settlement_group"("p_settlement_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_ledger_settlement_group"("p_settlement_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ledger_settlement_group"("p_settlement_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_ledger_settlement_group"("p_settlement_id" "uuid") TO "authenticated";


--
-- Name: get_ledger_since("uuid", bigint, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_ledger_since"("p_group_id" "uuid", "p_after_seq" bigint, "p_limit" integer DEFAULT 500) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_limit integer;
  v_last_seq bigint;
  v_facts jsonb;
  v_has_more boolean := false;
  v_ledger_version bigint;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_after_seq IS NULL OR p_after_seq < 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  v_limit := COALESCE(p_limit, 500);
  IF v_limit < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_limit := least(v_limit, 500);

  WITH all_facts AS (
    SELECT v.seq AS fact_seq,
           jsonb_build_object(
             'kind', 'expense_version',
             'seq', v.seq,
             'groupId', v.group_id,
             'expenseId', v.expense_id,
             'versionNo', v.version_no,
             'authorId', v.author_id,
             'authorGeneration', v.author_generation,
             'epoch', v.epoch,
             'schemaVersion', v.schema_version,
             'lifecycle', v.lifecycle::text,
             'participantUserIds', to_jsonb(v.participant_user_ids),
             'guestIds', to_jsonb(v.guest_ids),
             'moneyCt', '\x' || encode(v.money_ct, 'hex'),
             'contentHash', '\x' || encode(v.content_hash, 'hex'),
             'prevHash', '\x' || encode(v.prev_hash, 'hex'),
             'signature', '\x' || encode(v.signature, 'hex'),
             'createdAt', v.created_at
           ) AS fact
    FROM public.ledger_expense_versions v
    WHERE v.group_id = p_group_id AND v.seq > p_after_seq
    UNION ALL
    SELECT s.seq,
           jsonb_build_object(
             'kind', 'settlement',
             'seq', s.seq,
             'groupId', s.group_id,
             'settlementId', s.id,
             'operationId', s.operation_id,
             'fromKind', s.from_kind::text,
             'fromId', s.from_id,
             'toUserId', s.to_user_id,
             'authorId', s.author_id,
             'authorGeneration', s.author_generation,
             'epoch', s.epoch,
             'schemaVersion', s.schema_version,
             'moneyCt', '\x' || encode(s.money_ct, 'hex'),
             'signature', '\x' || encode(s.signature, 'hex'),
             'allowOverpay', s.allow_overpay,
             'createdAt', s.created_at
           )
    FROM public.ledger_settlements s
    WHERE s.group_id = p_group_id AND s.seq > p_after_seq
    UNION ALL
    SELECT s.void_seq,
           jsonb_build_object(
             'kind', 'settlement_void',
             'seq', s.void_seq,
             'groupId', s.group_id,
             'settlementId', s.id,
             'authorId', s.void_author_id,
             'authorGeneration', s.void_author_generation,
             'signature', '\x' || encode(s.void_signature, 'hex'),
             'createdAt', s.voided_at
           )
    FROM public.ledger_settlements s
    WHERE s.group_id = p_group_id AND s.void_seq IS NOT NULL AND s.void_seq > p_after_seq
    UNION ALL
    SELECT m.seq,
           jsonb_build_object(
             'kind', 'membership',
             'seq', m.seq,
             'groupId', m.group_id,
             'userId', m.user_id,
             'change', m.change,
             'createdAt', m.created_at
           )
    FROM public.ledger_membership_facts m
    WHERE m.group_id = p_group_id AND m.seq > p_after_seq
    UNION ALL
    SELECT g.claimed_seq,
           jsonb_build_object(
             'kind', 'guest_claim',
             'seq', g.claimed_seq,
             'groupId', g.group_id,
             'guestId', g.id,
             'userId', g.claimed_by,
             'createdAt', g.claimed_at
           )
    FROM public.ledger_guests g
    WHERE g.group_id = p_group_id
      AND g.claimed_by IS NOT NULL AND g.claimed_seq IS NOT NULL AND g.claimed_seq > p_after_seq
  )
  SELECT COALESCE(jsonb_agg(fact ORDER BY fact_seq), '[]'::jsonb), max(fact_seq)
  INTO v_facts, v_last_seq
  FROM (SELECT fact, fact_seq FROM all_facts ORDER BY fact_seq LIMIT v_limit) page;

  IF v_last_seq IS NOT NULL THEN
    v_has_more :=
       EXISTS (SELECT 1 FROM public.ledger_expense_versions x WHERE x.group_id = p_group_id AND x.seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_settlements x WHERE x.group_id = p_group_id AND x.seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_settlements x WHERE x.group_id = p_group_id AND x.void_seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_membership_facts x WHERE x.group_id = p_group_id AND x.seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_guests x WHERE x.group_id = p_group_id AND x.claimed_seq > v_last_seq);
  END IF;

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  RETURN jsonb_build_object('facts', v_facts, 'ledgerVersion', v_ledger_version, 'hasMore', v_has_more);
END;
$$;


ALTER FUNCTION "public"."get_ledger_since"("p_group_id" "uuid", "p_after_seq" bigint, "p_limit" integer) OWNER TO "postgres";

--
-- Name: FUNCTION "get_ledger_since"("p_group_id" "uuid", "p_after_seq" bigint, "p_limit" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_ledger_since"("p_group_id" "uuid", "p_after_seq" bigint, "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ledger_since"("p_group_id" "uuid", "p_after_seq" bigint, "p_limit" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_ledger_since"("p_group_id" "uuid", "p_after_seq" bigint, "p_limit" integer) TO "authenticated";


--
-- Name: get_my_expense_contents(timestamp with time zone, "uuid", integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_my_expense_contents"("p_before_created_at" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_before_id" "uuid" DEFAULT NULL::"uuid", "p_limit" integer DEFAULT 50) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_limit integer;
  v_rows jsonb;
BEGIN
  v_actor := public.current_user_id();

  IF (p_before_created_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_limit := COALESCE(p_limit, 50);
  IF v_limit < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_limit := least(v_limit, 50);

  SELECT COALESCE(jsonb_agg(page.row ORDER BY page.created_at DESC, page.expense_id DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT jsonb_build_object(
             'expenseId', e.id,
             'groupId', e.group_id,
             'versionNo', v.version_no,
             'epoch', v.epoch,
             'contentCt', '\x' || encode(v.content_ct, 'hex'),
             'createdAt', e.created_at
           ) AS row,
           e.created_at,
           e.id AS expense_id
    FROM public.ledger_expenses e
    JOIN public.ledger_expense_versions v
      ON v.expense_id = e.id AND v.version_no = e.current_version_no
    WHERE (e.creator_id = v_actor OR v_actor = ANY (v.participant_user_ids))
      AND EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = e.group_id
          AND gm.user_id = v_actor
          AND gm.status IN ('invited', 'accepted')
      )
      AND (p_before_created_at IS NULL OR (e.created_at, e.id) < (p_before_created_at, p_before_id))
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT v_limit
  ) page;

  RETURN v_rows;
END;
$$;


ALTER FUNCTION "public"."get_my_expense_contents"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) OWNER TO "postgres";

--
-- Name: FUNCTION "get_my_expense_contents"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_my_expense_contents"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_expense_contents"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_expense_contents"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) TO "authenticated";


--
-- Name: ledger_event_json(bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."ledger_event_json"("p_event_id" bigint) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object(
    'id', ev.id, 'groupId', ev.group_id, 'actorId', ev.actor_id, 'kind', ev.kind,
    'expenseId', ev.ledger_expense_id, 'settlementId', ev.ledger_settlement_id,
    'subjectUserId', ev.subject_user_id, 'payload', ev.payload, 'createdAt', ev.created_at,
    'actor', public.ledger_user_profile_json(ev.actor_id),
    'ledgerPosition', CASE WHEN ev.ledger_seq IS NOT NULL THEN jsonb_build_object(
      'seq', ev.ledger_seq,
      'versionNo', (
        SELECT v.version_no FROM public.ledger_expense_versions v
        WHERE v.group_id = ev.group_id AND v.seq = ev.ledger_seq
      )
    ) END
  )
  FROM public.group_events ev
  WHERE ev.id = p_event_id
$$;


ALTER FUNCTION "public"."ledger_event_json"("p_event_id" bigint) OWNER TO "postgres";

--
-- Name: FUNCTION "ledger_event_json"("p_event_id" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."ledger_event_json"("p_event_id" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ledger_event_json"("p_event_id" bigint) TO "service_role";


--
-- Name: ledger_group_metadata_json("uuid", "uuid", smallint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."ledger_group_metadata_json"("p_group_id" "uuid", "p_viewer" "uuid", "p_chat_version" smallint) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  WITH membership AS (
    SELECT group_id, status, invited_by, archived_at FROM public.group_members
    WHERE group_id = p_group_id AND user_id = p_viewer AND status IN ('invited', 'accepted')
  ), visible_messages AS NOT MATERIALIZED (
    SELECT m.id, m.sender_id, m.created_at, m.erased_at
    FROM public.chat_messages m
    WHERE m.group_id = p_group_id
      AND (m.ct IS NOT NULL OR m.erased_at IS NOT NULL)
      AND EXISTS (SELECT 1 FROM membership WHERE status = 'accepted')
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE b.blocker_id = p_viewer AND b.blocked_id = m.sender_id
      )
  )
  SELECT jsonb_build_object(
    'group', jsonb_build_object(
      'id', g.id, 'kind', g.kind, 'creatorId', g.creator_id,
      'dmUserA', g.dm_user_a, 'dmUserB', g.dm_user_b, 'createdAt', g.created_at,
      'ledgerVersion', CASE WHEN viewer.status = 'accepted' THEN g.ledger_version ELSE 0 END
    ),
    'profile', CASE WHEN g.kind = 'group' AND g.profile_ct IS NOT NULL THEN jsonb_build_object(
      'epoch', g.profile_epoch,
      'revision', g.profile_revision,
      'ct', to_jsonb(g.profile_ct)
    ) END,
    'dmCounterparty', CASE WHEN g.kind = 'dm' THEN
      public.ledger_user_profile_json(CASE WHEN g.dm_user_a = p_viewer THEN g.dm_user_b ELSE g.dm_user_a END)
    END,
    'dmState', CASE WHEN g.dm_closed_at IS NULL THEN 'normal' ELSE 'declined' END,
    'members', (
      SELECT jsonb_agg(jsonb_build_object(
        'groupId', gm.group_id, 'userId', gm.user_id, 'status', gm.status,
        'invitedBy', gm.invited_by, 'acceptedAt', gm.accepted_at,
        'user', public.ledger_user_profile_json(gm.user_id)
      ) ORDER BY gm.created_at, gm.user_id)
      FROM public.group_members gm
      WHERE gm.group_id = g.id
        AND (viewer.status = 'accepted' OR gm.user_id IN (p_viewer, viewer.invited_by))
    ),
    'lastEventId', CASE WHEN viewer.status = 'accepted' THEN COALESCE((
      SELECT max(ev.id) FROM public.group_events ev WHERE ev.group_id = g.id
    ), 0) ELSE 0 END,
    'lastMessage', (
      SELECT public.sealed_chat_message_json(m.id)
      FROM visible_messages m ORDER BY m.created_at DESC, m.id DESC LIMIT 1
    ),
    'unreadCount', (
      SELECT count(*)::integer FROM visible_messages m
      LEFT JOIN public.conversation_reads cr ON cr.group_id = g.id AND cr.user_id = p_viewer
      WHERE m.sender_id <> p_viewer
        AND (cr.last_read_message_id IS NULL OR (m.created_at, m.id) > (cr.last_read_at, cr.last_read_message_id))
    ),
    'lastActivityAt', CASE WHEN viewer.status = 'accepted' THEN GREATEST(
      g.created_at,
      (SELECT max(ev.created_at) FROM public.group_events ev WHERE ev.group_id = g.id AND ev.kind <> 'assignment_room_opened'),
      (SELECT max(m.created_at) FROM visible_messages m)
    ) END,
    'archivedAt', CASE WHEN viewer.status = 'accepted' THEN viewer.archived_at END,
    'financialHistorySharedAt', CASE WHEN viewer.status = 'accepted' THEN g.financial_history_shared_at END,
    'formerMembers', CASE WHEN viewer.status = 'accepted' THEN COALESCE((
      SELECT jsonb_agg(public.ledger_user_profile_json(d.user_id) ORDER BY d.user_id)
      FROM (
        SELECT f.user_id FROM public.ledger_membership_facts f WHERE f.group_id = g.id AND f.change = 'departed'
        UNION
        SELECT dep.user_id FROM public.group_member_departures dep WHERE dep.group_id = g.id
      ) d
      WHERE EXISTS (SELECT 1 FROM public.users u WHERE u.id = d.user_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.group_members gm
          WHERE gm.group_id = g.id AND gm.user_id = d.user_id AND gm.status = 'accepted'
        )
    ), '[]'::jsonb) ELSE '[]'::jsonb END
  )
  FROM membership viewer
  JOIN public.groups g ON g.id = viewer.group_id
$$;


ALTER FUNCTION "public"."ledger_group_metadata_json"("p_group_id" "uuid", "p_viewer" "uuid", "p_chat_version" smallint) OWNER TO "postgres";

--
-- Name: FUNCTION "ledger_group_metadata_json"("p_group_id" "uuid", "p_viewer" "uuid", "p_chat_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."ledger_group_metadata_json"("p_group_id" "uuid", "p_viewer" "uuid", "p_chat_version" smallint) FROM PUBLIC;


--
-- Name: ledger_me_json("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."ledger_me_json"("p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_out jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', u.id,
    'handle', u.handle,
    'name', u.name,
    'avatarUrl', u.avatar_url,
    'isBot', u.is_bot,
    'email', u.email,
    'onboarded', u.onboarded,
    'notificationPreferences', u.notification_preferences
  ) INTO v_out
  FROM public.users u
  WHERE u.id = p_user_id;
  RETURN v_out;
END;
$$;


ALTER FUNCTION "public"."ledger_me_json"("p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "ledger_me_json"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."ledger_me_json"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ledger_me_json"("p_user_id" "uuid") TO "service_role";


--
-- Name: ledger_user_profile_json("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."ledger_user_profile_json"("p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_out jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', u.id,
    'handle', u.handle,
    'name', u.name,
    'avatarUrl', u.avatar_url,
    'isBot', u.is_bot
  ) INTO v_out
  FROM public.users u
  WHERE u.id = p_user_id;
  RETURN v_out;
END;
$$;


ALTER FUNCTION "public"."ledger_user_profile_json"("p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "ledger_user_profile_json"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."ledger_user_profile_json"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ledger_user_profile_json"("p_user_id" "uuid") TO "service_role";


--
-- Name: next_ledger_seq("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."next_ledger_seq"("p_group_id" "uuid") RETURNS bigint
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  UPDATE public.groups SET ledger_version = ledger_version + 1
  WHERE id = p_group_id
  RETURNING ledger_version;
$$;


ALTER FUNCTION "public"."next_ledger_seq"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "next_ledger_seq"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."next_ledger_seq"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."next_ledger_seq"("p_group_id" "uuid") TO "service_role";


--
-- Name: send_nudge("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."send_nudge"("p_group_id" "uuid", "p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_ledger_version bigint;
  v_event_id bigint;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  IF EXISTS (
    SELECT 1 FROM public.groups
    WHERE id = p_group_id AND kind = 'dm' AND dm_closed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_closed';
  END IF;

  IF NOT public.is_member(p_group_id, p_user_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'counterparty_not_member';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.group_events
    WHERE group_id = p_group_id
      AND kind = 'nudge'
      AND actor_id = v_actor
      AND subject_user_id = p_user_id
      AND created_at > now() - interval '24 hours'
      AND (notified_at IS NOT NULL OR created_at > now() - interval '5 minutes')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'nudge_cooldown';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, p_user_id);

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_ledger_event(
    p_group_id,
    'nudge',
    v_actor,
    p_subject_user_id => p_user_id
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;


ALTER FUNCTION "public"."send_nudge"("p_group_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "send_nudge"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."send_nudge"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."send_nudge"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."send_nudge"("p_group_id" "uuid", "p_user_id" "uuid") TO "authenticated";

COMMIT;
