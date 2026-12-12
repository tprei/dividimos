-- Initial schema of the end-to-end encrypted ledger: chat, direct messages, read state and reports.

BEGIN;

SET LOCAL check_function_bodies = false;

SELECT pg_catalog.set_config('search_path', '', true);

--
-- Name: chat_messages; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."chat_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "sender_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "erased_at" timestamp with time zone,
    "ct" "bytea",
    "epoch" integer,
    "sender_generation" integer,
    "commitment" "bytea",
    "signature" "bytea",
    CONSTRAINT "chat_messages_sealed_only" CHECK (((("erased_at" IS NULL) AND ("ct" IS NOT NULL) AND ("epoch" IS NOT NULL) AND ("sender_generation" IS NOT NULL) AND ("commitment" IS NOT NULL) AND ("signature" IS NOT NULL) AND ("epoch" >= 1) AND ("sender_generation" >= 1) AND (("octet_length"("ct") >= 62) AND ("octet_length"("ct") <= 8192)) AND ("octet_length"("commitment") = 32) AND ("octet_length"("signature") = 64)) OR (("erased_at" IS NOT NULL) AND ("ct" IS NULL) AND ("epoch" IS NULL) AND ("sender_generation" IS NULL) AND ("commitment" IS NULL) AND ("signature" IS NULL))))
);


ALTER TABLE "public"."chat_messages" OWNER TO "postgres";

--
-- Name: chat_messages chat_messages_client_id_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_client_id_key" UNIQUE ("client_id");


--
-- Name: chat_messages chat_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id");


--
-- Name: chat_messages_group_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "chat_messages_group_idx" ON "public"."chat_messages" USING "btree" ("group_id", "created_at" DESC, "id" DESC);


--
-- Name: chat_messages_group_sender_sealed_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "chat_messages_group_sender_sealed_idx" ON "public"."chat_messages" USING "btree" ("group_id", "sender_id") WHERE ("ct" IS NOT NULL);


--
-- Name: chat_messages; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."chat_messages" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "chat_messages"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."chat_messages" TO "service_role";


--
-- Name: conversation_reads; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."conversation_reads" (
    "user_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "last_read_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_read_message_id" "uuid"
);


ALTER TABLE "public"."conversation_reads" OWNER TO "postgres";

--
-- Name: conversation_reads conversation_reads_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."conversation_reads"
    ADD CONSTRAINT "conversation_reads_pkey" PRIMARY KEY ("user_id", "group_id");


--
-- Name: conversation_reads; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."conversation_reads" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "conversation_reads"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."conversation_reads" TO "service_role";


--
-- Name: dm_opt_outs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."dm_opt_outs" (
    "user_id" "uuid" NOT NULL,
    "other_user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "dm_opt_outs_check" CHECK (("user_id" <> "other_user_id"))
);


ALTER TABLE "public"."dm_opt_outs" OWNER TO "postgres";

--
-- Name: dm_opt_outs dm_opt_outs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."dm_opt_outs"
    ADD CONSTRAINT "dm_opt_outs_pkey" PRIMARY KEY ("user_id", "other_user_id");


--
-- Name: dm_opt_outs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."dm_opt_outs" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "dm_opt_outs"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."dm_opt_outs" TO "service_role";


--
-- Name: reports; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."reports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "reporter_id" "uuid" NOT NULL,
    "target_user_id" "uuid" NOT NULL,
    "message_id" "uuid",
    "group_id" "uuid",
    "reason" "public"."report_reason" NOT NULL,
    "details" "text",
    "message_snapshot" "text",
    "status" "public"."report_status" DEFAULT 'open'::"public"."report_status" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "notified_at" timestamp with time zone,
    "resolved_at" timestamp with time zone,
    "resolution_note" "text",
    CONSTRAINT "reports_details_bounds" CHECK ((("details" IS NULL) OR (("length"("details") >= 1) AND ("length"("details") <= 1000)))),
    CONSTRAINT "reports_distinct_users" CHECK (("reporter_id" <> "target_user_id")),
    CONSTRAINT "reports_resolution_valid" CHECK (((("status" = 'open'::"public"."report_status") AND ("resolved_at" IS NULL) AND ("resolution_note" IS NULL)) OR (("status" = ANY (ARRAY['resolved'::"public"."report_status", 'dismissed'::"public"."report_status"])) AND ("resolved_at" IS NOT NULL) AND ("resolution_note" IS NOT NULL) AND (("length"("btrim"("resolution_note")) >= 1) AND ("length"("btrim"("resolution_note")) <= 2000))))),
    CONSTRAINT "reports_snapshot_bounds" CHECK ((("message_snapshot" IS NULL) OR ("length"("message_snapshot") <= 2000))),
    CONSTRAINT "reports_source_context" CHECK ((("message_id" IS NOT NULL) OR (("group_id" IS NULL) AND ("message_snapshot" IS NULL))))
);


ALTER TABLE "public"."reports" OWNER TO "postgres";

--
-- Name: reports reports_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."reports"
    ADD CONSTRAINT "reports_pkey" PRIMARY KEY ("id");


--
-- Name: reports_reporter_message_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "reports_reporter_message_key" ON "public"."reports" USING "btree" ("reporter_id", "message_id") WHERE (("message_id" IS NOT NULL) AND ("status" = 'open'::"public"."report_status"));


--
-- Name: reports_reporter_target_key; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "reports_reporter_target_key" ON "public"."reports" USING "btree" ("reporter_id", "target_user_id") WHERE (("message_id" IS NULL) AND ("status" = 'open'::"public"."report_status"));


--
-- Name: reports_review_queue_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "reports_review_queue_idx" ON "public"."reports" USING "btree" ("status", "created_at");


--
-- Name: reports; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."reports" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "reports"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."reports" TO "service_role";


--
-- Name: chat_messages chat_messages_group_epoch_fk; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_group_epoch_fk" FOREIGN KEY ("group_id", "epoch") REFERENCES "public"."group_epochs"("group_id", "epoch");


--
-- Name: chat_messages chat_messages_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: chat_messages chat_messages_sender_generation_fk; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_sender_generation_fk" FOREIGN KEY ("sender_id", "sender_generation") REFERENCES "public"."account_keys"("user_id", "generation");


--
-- Name: chat_messages chat_messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."chat_messages"
    ADD CONSTRAINT "chat_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id");


--
-- Name: conversation_reads conversation_reads_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."conversation_reads"
    ADD CONSTRAINT "conversation_reads_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: conversation_reads conversation_reads_last_read_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."conversation_reads"
    ADD CONSTRAINT "conversation_reads_last_read_message_id_fkey" FOREIGN KEY ("last_read_message_id") REFERENCES "public"."chat_messages"("id");


--
-- Name: conversation_reads conversation_reads_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."conversation_reads"
    ADD CONSTRAINT "conversation_reads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: dm_opt_outs dm_opt_outs_other_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."dm_opt_outs"
    ADD CONSTRAINT "dm_opt_outs_other_user_id_fkey" FOREIGN KEY ("other_user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: dm_opt_outs dm_opt_outs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."dm_opt_outs"
    ADD CONSTRAINT "dm_opt_outs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: reports reports_group_fk; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."reports"
    ADD CONSTRAINT "reports_group_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE SET NULL;


--
-- Name: reports reports_reporter_fk; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."reports"
    ADD CONSTRAINT "reports_reporter_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: reports reports_target_fk; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."reports"
    ADD CONSTRAINT "reports_target_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: assert_dm_open("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."assert_dm_open"("p_group_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.groups
    WHERE id = p_group_id AND kind = 'dm' AND dm_closed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_closed';
  END IF;
END;
$$;


ALTER FUNCTION "public"."assert_dm_open"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "assert_dm_open"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_dm_open"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_dm_open"("p_group_id" "uuid") TO "service_role";


--
-- Name: assert_dm_pair_allowed("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."assert_dm_pair_allowed"("p_group_id" "uuid", "p_user_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_kind group_kind;
  v_user_a uuid;
  v_user_b uuid;
BEGIN
  SELECT kind, dm_user_a, dm_user_b
  INTO v_kind, v_user_a, v_user_b
  FROM groups
  WHERE id = p_group_id;

  IF v_kind = 'dm' AND (p_user_id IS DISTINCT FROM v_user_a AND p_user_id IS DISTINCT FROM v_user_b) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;
END;
$$;


ALTER FUNCTION "public"."assert_dm_pair_allowed"("p_group_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "assert_dm_pair_allowed"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_dm_pair_allowed"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_dm_pair_allowed"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: erase_chat_message("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."erase_chat_message"("p_message_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_message jsonb;
BEGIN
  v_message := public.erase_chat_message_content(p_message_id);
  PERFORM public.purge_realtime_message(p_message_id);
  PERFORM realtime.send(jsonb_build_object('group_id', v_message -> 'groupId'),
    'chat_activity', 'group:' || (v_message ->> 'groupId'), true);
  RETURN v_message;
END;
$$;


ALTER FUNCTION "public"."erase_chat_message"("p_message_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "erase_chat_message"("p_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."erase_chat_message"("p_message_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."erase_chat_message"("p_message_id" "uuid") TO "service_role";


--
-- Name: erase_chat_message_content("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."erase_chat_message_content"("p_message_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_group_id uuid;
  v_sender_id uuid;
  v_message jsonb;
  v_rec record;
BEGIN
  SELECT group_id INTO v_group_id FROM public.chat_messages WHERE id = p_message_id;
  IF v_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM public.lock_group(v_group_id);

  UPDATE public.chat_messages
  SET ct = NULL, epoch = NULL, sender_generation = NULL,
      commitment = NULL, signature = NULL, erased_at = COALESCE(erased_at, now())
  WHERE id = p_message_id AND group_id = v_group_id
  RETURNING sender_id INTO v_sender_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_message := public.sealed_chat_message_json(p_message_id);
  FOR v_rec IN
    SELECT gm.user_id FROM public.group_members gm
    WHERE gm.group_id = v_group_id AND gm.status = 'accepted'
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE b.blocker_id = gm.user_id AND b.blocked_id = v_sender_id
      )
    FOR SHARE OF gm
  LOOP
    PERFORM realtime.send(
      jsonb_build_object('group_id', v_group_id, 'message', v_message),
      'sealed_message', 'user:' || v_rec.user_id::text, true);
  END LOOP;
  RETURN v_message;
END;
$$;


ALTER FUNCTION "public"."erase_chat_message_content"("p_message_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "erase_chat_message_content"("p_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."erase_chat_message_content"("p_message_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."erase_chat_message_content"("p_message_id" "uuid") TO "service_role";


--
-- Name: get_ledger_conversation("uuid", timestamp with time zone, "uuid", timestamp with time zone, bigint, integer, smallint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_ledger_conversation"("p_group_id" "uuid", "p_message_before_created_at" timestamp with time zone, "p_message_before_id" "uuid", "p_event_before_created_at" timestamp with time zone, "p_event_before_id" bigint, "p_limit" integer, "p_chat_version" smallint) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_messages jsonb;
  v_message_cursor jsonb;
  v_messages_complete boolean;
  v_events jsonb;
  v_event_cursor jsonb;
  v_events_complete boolean;
BEGIN
  PERFORM public.assert_member(p_group_id, v_viewer);
  IF (p_message_before_created_at IS NULL) <> (p_message_before_id IS NULL)
     OR (p_event_before_created_at IS NULL) <> (p_event_before_id IS NULL)
     OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
     OR p_chat_version IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  WITH page AS (
    SELECT m.id, m.created_at, row_number() OVER (ORDER BY m.created_at DESC, m.id DESC) AS row_no
    FROM public.chat_messages m
    WHERE m.group_id = p_group_id
      AND (m.ct IS NOT NULL OR m.erased_at IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b WHERE b.blocker_id = v_viewer AND b.blocked_id = m.sender_id
      )
      AND (p_message_before_id IS NULL
           OR (m.created_at, m.id) < (p_message_before_created_at, p_message_before_id))
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT p_limit + 1
  )
  SELECT
    COALESCE(jsonb_agg(public.sealed_chat_message_json(p.id) ORDER BY p.created_at DESC, p.id DESC)
      FILTER (WHERE p.row_no <= p_limit), '[]'::jsonb),
    count(*) <= p_limit,
    COALESCE((
      SELECT jsonb_build_object('createdAt', last_row.created_at, 'id', last_row.id)
      FROM page last_row
      WHERE last_row.row_no = p_limit AND (SELECT count(*) FROM page) > p_limit
    ), 'null'::jsonb)
  INTO v_messages, v_messages_complete, v_message_cursor
  FROM page p;

  WITH page AS (
    SELECT ev.id, ev.created_at, ev.kind,
      CASE
        WHEN ev.kind = 'assignment_room_opened'
         AND ev.payload ->> 'roomId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (ev.payload ->> 'roomId')::uuid
      END AS room_id,
      row_number() OVER (ORDER BY ev.created_at DESC, ev.id DESC) AS row_no
    FROM public.group_events ev
    WHERE ev.group_id = p_group_id
      AND (p_event_before_id IS NULL
           OR (ev.created_at, ev.id) < (p_event_before_created_at, p_event_before_id))
    ORDER BY ev.created_at DESC, ev.id DESC
    LIMIT p_limit + 1
  )
  SELECT
    COALESCE(jsonb_agg(
      CASE WHEN p.kind = 'assignment_room_opened' THEN
        public.ledger_event_json(p.id) || jsonb_build_object(
          'assignmentRoom', CASE
            WHEN EXISTS (
              SELECT 1 FROM public.assignment_rooms ar
              JOIN public.user_blocks b
                ON (b.blocker_id = v_viewer AND b.blocked_id = ar.host_user_id)
                OR (b.blocker_id = ar.host_user_id AND b.blocked_id = v_viewer)
              WHERE ar.id = p.room_id
            ) AND NOT EXISTS (
              SELECT 1 FROM public.assignment_room_participants ap
              WHERE ap.room_id = p.room_id AND ap.user_id = v_viewer AND ap.removed_at IS NULL
            ) THEN NULL
            ELSE public.assignment_room_summary_json(p.room_id)
          END,
          'assignmentRoomAccess', CASE
            WHEN EXISTS (
              SELECT 1 FROM public.assignment_room_participants ap
              WHERE ap.room_id = p.room_id AND ap.user_id = v_viewer AND ap.removed_at IS NULL
            ) THEN 'joined'
            WHEN EXISTS (
              SELECT 1 FROM public.assignment_room_participants ap
              WHERE ap.room_id = p.room_id AND ap.user_id = v_viewer
            ) THEN 'removed'
            ELSE 'none'
          END
        )
      ELSE public.ledger_event_json(p.id)
      END
      ORDER BY p.created_at DESC, p.id DESC
    ) FILTER (WHERE p.row_no <= p_limit), '[]'::jsonb),
    count(*) <= p_limit,
    COALESCE((
      SELECT jsonb_build_object('createdAt', last_row.created_at, 'id', last_row.id)
      FROM page last_row
      WHERE last_row.row_no = p_limit AND (SELECT count(*) FROM page) > p_limit
    ), 'null'::jsonb)
  INTO v_events, v_events_complete, v_event_cursor
  FROM page p;

  RETURN jsonb_build_object(
    'messages', v_messages,
    'messageCursor', v_message_cursor,
    'messagesComplete', v_messages_complete,
    'events', v_events,
    'eventCursor', v_event_cursor,
    'eventsComplete', v_events_complete,
    'readWatermark', (
      SELECT jsonb_build_object('lastReadAt', cr.last_read_at, 'lastReadMessageId', cr.last_read_message_id)
      FROM public.conversation_reads cr
      WHERE cr.user_id = v_viewer AND cr.group_id = p_group_id AND cr.last_read_message_id IS NOT NULL
    )
  );
END;
$_$;


ALTER FUNCTION "public"."get_ledger_conversation"("p_group_id" "uuid", "p_message_before_created_at" timestamp with time zone, "p_message_before_id" "uuid", "p_event_before_created_at" timestamp with time zone, "p_event_before_id" bigint, "p_limit" integer, "p_chat_version" smallint) OWNER TO "postgres";

--
-- Name: FUNCTION "get_ledger_conversation"("p_group_id" "uuid", "p_message_before_created_at" timestamp with time zone, "p_message_before_id" "uuid", "p_event_before_created_at" timestamp with time zone, "p_event_before_id" bigint, "p_limit" integer, "p_chat_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_ledger_conversation"("p_group_id" "uuid", "p_message_before_created_at" timestamp with time zone, "p_message_before_id" "uuid", "p_event_before_created_at" timestamp with time zone, "p_event_before_id" bigint, "p_limit" integer, "p_chat_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ledger_conversation"("p_group_id" "uuid", "p_message_before_created_at" timestamp with time zone, "p_message_before_id" "uuid", "p_event_before_created_at" timestamp with time zone, "p_event_before_id" bigint, "p_limit" integer, "p_chat_version" smallint) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_ledger_conversation"("p_group_id" "uuid", "p_message_before_created_at" timestamp with time zone, "p_message_before_id" "uuid", "p_event_before_created_at" timestamp with time zone, "p_event_before_id" bigint, "p_limit" integer, "p_chat_version" smallint) TO "authenticated";


--
-- Name: get_or_create_dm("uuid", "jsonb", "uuid", "bytea", "bytea", integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_or_create_dm"("p_user_id" "uuid", "p_wraps" "jsonb", "p_group_id" "uuid" DEFAULT NULL::"uuid", "p_commitment" "bytea" DEFAULT NULL::"bytea", "p_signature" "bytea" DEFAULT NULL::"bytea", "p_creator_generation" integer DEFAULT NULL::integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_user_a uuid;
  v_user_b uuid;
  v_group_id uuid;
  v_ledger_version bigint;
  v_created boolean;
  v_event_id bigint;
  v_attempt integer;
  v_member_count integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_user_id AND u.onboarded AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, p_user_id);

  v_user_a := LEAST(v_actor, p_user_id);
  v_user_b := GREATEST(v_actor, p_user_id);

  SELECT id, ledger_version INTO v_group_id, v_ledger_version
  FROM public.groups
  WHERE kind = 'dm' AND dm_user_a = v_user_a AND dm_user_b = v_user_b AND dm_closed_at IS NULL
  FOR UPDATE;

  IF v_group_id IS NOT NULL THEN
    v_created := false;
  ELSE
    IF p_group_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'keyring_required';
    END IF;

    IF EXISTS (SELECT 1 FROM public.groups WHERE id = p_group_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    PERFORM public.assert_epoch_proof_creator(v_actor, p_commitment, p_signature, p_creator_generation);

    IF NOT public.increment_rate_limit('dm_creates', v_actor::text, 30, 3600) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_rate_limited';
    END IF;

    PERFORM public.reserve_group_id(p_group_id);

    FOR v_attempt IN 1 .. 2 LOOP
      BEGIN
        INSERT INTO public.groups (id, kind, creator_id, dm_user_a, dm_user_b, current_epoch)
        VALUES (p_group_id, 'dm', v_actor, v_user_a, v_user_b, 1)
        ON CONFLICT (dm_user_a, dm_user_b) WHERE kind = 'dm' AND dm_closed_at IS NULL DO NOTHING
        RETURNING id, ledger_version INTO v_group_id, v_ledger_version;
      EXCEPTION
        WHEN unique_violation THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END;

      IF v_group_id IS NOT NULL THEN
        v_created := true;
        EXIT;
      END IF;

      SELECT id, ledger_version INTO v_group_id, v_ledger_version
      FROM public.groups
      WHERE kind = 'dm' AND dm_user_a = v_user_a AND dm_user_b = v_user_b AND dm_closed_at IS NULL
      FOR UPDATE;

      IF v_group_id IS NOT NULL THEN
        v_created := false;
        EXIT;
      END IF;

      IF v_attempt = 2 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_not_found';
      END IF;
    END LOOP;
  END IF;

  PERFORM public.lock_group(v_group_id);

  IF EXISTS (
    SELECT 1 FROM public.dm_opt_outs
    WHERE user_id = p_user_id AND other_user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = v_group_id AND user_id IN (v_actor, p_user_id)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  IF v_created THEN
    INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
    VALUES (v_group_id, v_actor, 'accepted', now());

    INSERT INTO public.group_members (group_id, user_id, status, invited_by)
    VALUES (v_group_id, p_user_id, 'invited', v_actor);

    v_member_count := public.assert_keyring_wraps_complete(v_group_id, 1, p_wraps);

    INSERT INTO public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
    VALUES (v_group_id, 1, v_actor, p_commitment, p_signature, p_creator_generation);

    IF public.store_keyring_wraps(v_group_id, v_actor, p_wraps) <> v_member_count THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
    END IF;

    v_event_id := public.emit_ledger_event(
      v_group_id,
      'member_invited',
      v_actor,
      p_subject_user_id => p_user_id,
      p_payload => jsonb_build_object('userIds', jsonb_build_array(p_user_id))
    );

    PERFORM public.broadcast_user(p_user_id, v_group_id);
  END IF;

  DELETE FROM public.dm_opt_outs
  WHERE user_id = v_actor AND other_user_id = p_user_id;

  RETURN jsonb_build_object(
    'groupId', v_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id,
    'created', v_created
  );
END;
$$;


ALTER FUNCTION "public"."get_or_create_dm"("p_user_id" "uuid", "p_wraps" "jsonb", "p_group_id" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) OWNER TO "postgres";

--
-- Name: FUNCTION "get_or_create_dm"("p_user_id" "uuid", "p_wraps" "jsonb", "p_group_id" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_or_create_dm"("p_user_id" "uuid", "p_wraps" "jsonb", "p_group_id" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_or_create_dm"("p_user_id" "uuid", "p_wraps" "jsonb", "p_group_id" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_or_create_dm"("p_user_id" "uuid", "p_wraps" "jsonb", "p_group_id" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "authenticated";


--
-- Name: mark_read("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."mark_read"("p_group_id" "uuid", "p_last_read_message_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_actor uuid;
  v_last_read_at timestamptz;
BEGIN
  v_actor := current_user_id();

  IF p_group_id IS NULL OR p_last_read_message_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM assert_member(p_group_id, v_actor);

  SELECT created_at
  INTO v_last_read_at
  FROM chat_messages
  WHERE id = p_last_read_message_id
    AND group_id = p_group_id
    AND sender_id <> v_actor;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  INSERT INTO conversation_reads (user_id, group_id, last_read_at, last_read_message_id)
  VALUES (v_actor, p_group_id, v_last_read_at, p_last_read_message_id)
  ON CONFLICT (user_id, group_id)
  DO UPDATE
  SET last_read_at = EXCLUDED.last_read_at,
      last_read_message_id = EXCLUDED.last_read_message_id
  WHERE conversation_reads.last_read_message_id IS NULL
     OR (EXCLUDED.last_read_at, EXCLUDED.last_read_message_id)
        > (conversation_reads.last_read_at, conversation_reads.last_read_message_id);
END;
$$;


ALTER FUNCTION "public"."mark_read"("p_group_id" "uuid", "p_last_read_message_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "mark_read"("p_group_id" "uuid", "p_last_read_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."mark_read"("p_group_id" "uuid", "p_last_read_message_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mark_read"("p_group_id" "uuid", "p_last_read_message_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."mark_read"("p_group_id" "uuid", "p_last_read_message_id" "uuid") TO "authenticated";


--
-- Name: mark_report_notified("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."mark_report_notified"("p_report_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF p_report_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  UPDATE public.reports
  SET notified_at = COALESCE(notified_at, now())
  WHERE id = p_report_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'report_not_found';
  END IF;
END;
$$;


ALTER FUNCTION "public"."mark_report_notified"("p_report_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "mark_report_notified"("p_report_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."mark_report_notified"("p_report_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mark_report_notified"("p_report_id" "uuid") TO "service_role";


--
-- Name: purge_realtime_message("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."purge_realtime_message"("p_message_id" "uuid") RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  DELETE FROM realtime.messages r
  WHERE r.event IN ('message', 'sealed_message')
    AND r.payload -> 'message' ->> 'id' = p_message_id::text
    AND (r.payload -> 'message' ->> 'content' IS NOT NULL
         OR r.payload -> 'message' ->> 'ct' IS NOT NULL);
$$;


ALTER FUNCTION "public"."purge_realtime_message"("p_message_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "purge_realtime_message"("p_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."purge_realtime_message"("p_message_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."purge_realtime_message"("p_message_id" "uuid") TO "service_role";


--
-- Name: read_report_chat_binding("uuid", "uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."read_report_chat_binding"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_message_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_reporter_deleted_at timestamptz;
  v_group_id uuid;
  v_sender_id uuid;
  v_live boolean;
  v_result jsonb;
BEGIN
  SELECT u.deleted_at INTO v_reporter_deleted_at FROM public.users u WHERE u.id = p_reporter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;
  IF v_reporter_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'account_deleted';
  END IF;

  SELECT m.group_id, m.sender_id, m.erased_at IS NULL AND m.ct IS NOT NULL
  INTO v_group_id, v_sender_id, v_live
  FROM public.chat_messages m WHERE m.id = p_message_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_not_found';
  END IF;
  IF NOT public.is_member(v_group_id, p_reporter_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
  -- A block refuses only a first report; a stored one stays deliverable on retry.
  SELECT jsonb_build_object('kind', 'reported', 'report', jsonb_build_object(
    'report_id', r.id,
    'reason', r.reason,
    'details', r.details,
    'message_snapshot', r.message_snapshot,
    'notified_at', r.notified_at,
    'reporter_handle', reporter.handle,
    'target_handle', target.handle,
    'group_id', r.group_id
  )) INTO v_result
  FROM public.reports r
  JOIN public.users reporter ON reporter.id = r.reporter_id
  JOIN public.users target ON target.id = r.target_user_id
  WHERE r.reporter_id = p_reporter_id AND r.message_id = p_message_id
    AND r.target_user_id = p_target_user_id AND r.target_user_id = v_sender_id
    AND r.group_id = v_group_id AND r.status = 'open';
  IF FOUND THEN
    RETURN v_result;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_blocks b
    WHERE b.blocker_id = p_reporter_id AND b.blocked_id = v_sender_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_not_found';
  END IF;
  IF NOT v_live THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_not_found';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_target_user_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  IF p_target_user_id = p_reporter_id OR p_target_user_id <> v_sender_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT jsonb_build_object(
    'kind', 'live',
    'groupId', m.group_id,
    'clientId', m.client_id,
    'epoch', m.epoch,
    'senderGeneration', m.sender_generation,
    'ctDigest', E'\\x' || encode(extensions.digest(m.ct, 'sha256'), 'hex'),
    'commitment', E'\\x' || encode(m.commitment, 'hex'),
    'authorSignature', E'\\x' || encode(m.signature, 'hex')
  ) INTO v_result
  FROM public.chat_messages m WHERE m.id = p_message_id;
  RETURN v_result;
END;
$$;


ALTER FUNCTION "public"."read_report_chat_binding"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_message_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "read_report_chat_binding"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."read_report_chat_binding"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_message_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."read_report_chat_binding"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_message_id" "uuid") TO "service_role";


--
-- Name: report_content("uuid", "uuid", "text", "uuid", "text", "text", "bytea", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."report_content"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_reason" "text", "p_message_id" "uuid", "p_details" "text", "p_message_snapshot" "text", "p_commitment" "bytea", "p_ct_digest" "bytea") RETURNS TABLE("report_id" "uuid", "reason" "public"."report_reason", "details" "text", "message_snapshot" "text", "notified_at" timestamp with time zone, "reporter_handle" "text", "target_handle" "text", "group_id" "uuid")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_group_id uuid;
  v_sender_id uuid;
  v_ct bytea;
  v_commitment bytea;
  v_report public.reports%ROWTYPE;
  v_reporter_deleted_at timestamptz;
  v_details text := NULLIF(btrim(p_details), '');
BEGIN
  IF p_reporter_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;

  IF p_message_id IS NOT NULL THEN
    SELECT g.id INTO v_group_id
    FROM public.chat_messages m JOIN public.groups g ON g.id = m.group_id
    WHERE m.id = p_message_id FOR UPDATE OF g;
  END IF;

  SELECT u.deleted_at INTO v_reporter_deleted_at
  FROM public.users u WHERE u.id = p_reporter_id FOR SHARE OF u;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;
  IF v_reporter_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'account_deleted';
  END IF;

  IF p_message_id IS NOT NULL THEN
    IF v_group_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_not_found';
    END IF;
    PERFORM public.assert_member(v_group_id, p_reporter_id);
    SELECT m.sender_id, m.ct, m.commitment INTO v_sender_id, v_ct, v_commitment
    FROM public.chat_messages m
    WHERE m.id = p_message_id AND m.group_id = v_group_id
      AND m.erased_at IS NULL AND m.ct IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE b.blocker_id = p_reporter_id AND b.blocked_id = m.sender_id
      )
    FOR SHARE OF m;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_not_found';
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_target_user_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  IF p_target_user_id = p_reporter_id
     OR (p_message_id IS NOT NULL AND v_sender_id <> p_target_user_id)
     OR p_reason IS NULL
     OR p_reason NOT IN (
       'assedio', 'discurso_de_odio', 'ameaca_ou_violencia',
       'conteudo_sexual', 'golpe_ou_spam', 'outro'
     )
     OR length(v_details) > 1000
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_message_id IS NULL THEN
    IF p_message_snapshot IS NOT NULL OR p_commitment IS NOT NULL OR p_ct_digest IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  ELSE
    -- The service verifies the signed text opening; SQL binds it to the still-live row.
    IF p_message_snapshot IS NULL OR length(p_message_snapshot) NOT BETWEEN 1 AND 2000
       OR octet_length(p_commitment) IS DISTINCT FROM 32
       OR octet_length(p_ct_digest) IS DISTINCT FROM 32
       OR p_commitment IS DISTINCT FROM v_commitment
       OR p_ct_digest IS DISTINCT FROM extensions.digest(v_ct, 'sha256') THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  END IF;

  INSERT INTO public.reports (
    reporter_id, target_user_id, message_id, group_id,
    reason, details, message_snapshot
  ) VALUES (
    p_reporter_id, p_target_user_id, p_message_id, v_group_id,
    p_reason::public.report_reason, v_details, p_message_snapshot
  ) ON CONFLICT DO NOTHING;

  SELECT r.* INTO v_report FROM public.reports r
  WHERE r.reporter_id = p_reporter_id AND r.target_user_id = p_target_user_id
    AND r.status = 'open'
    AND (
      (p_message_id IS NOT NULL AND r.message_id = p_message_id AND r.group_id = v_group_id)
      OR (p_message_id IS NULL AND r.message_id IS NULL)
    );
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'report_not_found';
  END IF;

  RETURN QUERY
  SELECT v_report.id, v_report.reason, v_report.details, v_report.message_snapshot,
         v_report.notified_at, reporter.handle, target.handle, v_report.group_id
  FROM public.users reporter
  JOIN public.users target ON target.id = v_report.target_user_id
  WHERE reporter.id = v_report.reporter_id;
END;
$$;


ALTER FUNCTION "public"."report_content"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_reason" "text", "p_message_id" "uuid", "p_details" "text", "p_message_snapshot" "text", "p_commitment" "bytea", "p_ct_digest" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "report_content"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_reason" "text", "p_message_id" "uuid", "p_details" "text", "p_message_snapshot" "text", "p_commitment" "bytea", "p_ct_digest" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."report_content"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_reason" "text", "p_message_id" "uuid", "p_details" "text", "p_message_snapshot" "text", "p_commitment" "bytea", "p_ct_digest" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."report_content"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_reason" "text", "p_message_id" "uuid", "p_details" "text", "p_message_snapshot" "text", "p_commitment" "bytea", "p_ct_digest" "bytea") TO "service_role";


--
-- Name: resolve_report("uuid", "text", "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."resolve_report"("p_report_id" "uuid", "p_status" "text", "p_note" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_note text := NULLIF(btrim(p_note), '');
BEGIN
  IF p_report_id IS NULL OR p_status IS NULL
     OR p_status NOT IN ('resolved', 'dismissed')
     OR v_note IS NULL OR length(v_note) > 2000
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  UPDATE public.reports
  SET status = p_status::public.report_status,
      resolution_note = v_note,
      resolved_at = now()
  WHERE id = p_report_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'report_not_found';
  END IF;
END;
$$;


ALTER FUNCTION "public"."resolve_report"("p_report_id" "uuid", "p_status" "text", "p_note" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "resolve_report"("p_report_id" "uuid", "p_status" "text", "p_note" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."resolve_report"("p_report_id" "uuid", "p_status" "text", "p_note" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."resolve_report"("p_report_id" "uuid", "p_status" "text", "p_note" "text") TO "service_role";


--
-- Name: sealed_chat_message_json("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."sealed_chat_message_json"("p_message_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_out jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', m.id, 'clientId', m.client_id, 'groupId', m.group_id, 'senderId', m.sender_id,
    'createdAt', to_jsonb(m.created_at),
    'sender', COALESCE(public.ledger_user_profile_json(m.sender_id), 'null'::jsonb),
    'erased', m.erased_at IS NOT NULL, 'epoch', m.epoch, 'senderGeneration', m.sender_generation,
    'ct', to_jsonb(m.ct), 'commitment', to_jsonb(m.commitment), 'signature', to_jsonb(m.signature)
  ) INTO v_out
  FROM public.chat_messages m WHERE m.id = p_message_id;
  RETURN v_out;
END;
$$;


ALTER FUNCTION "public"."sealed_chat_message_json"("p_message_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "sealed_chat_message_json"("p_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."sealed_chat_message_json"("p_message_id" "uuid") FROM PUBLIC;


--
-- Name: send_message("uuid", "uuid", integer, integer, "bytea", "bytea", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."send_message"("p_client_id" "uuid", "p_group_id" "uuid", "p_epoch" integer, "p_sender_generation" integer, "p_ct" "bytea", "p_commitment" "bytea", "p_signature" "bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_existing_id uuid; v_existing_sender uuid; v_existing_group uuid;
  v_existing_erased boolean; v_existing_epoch integer; v_existing_generation integer;
  v_existing_ct bytea; v_existing_commitment bytea; v_existing_signature bytea;
  v_rotation_required timestamptz; v_current_epoch integer;
  v_message_id uuid; v_created_at timestamptz;
  v_result jsonb; v_rec record;
BEGIN
  v_actor := public.current_user_id();

  IF p_client_id IS NULL OR p_group_id IS NULL
     OR p_epoch IS NULL OR p_epoch < 1
     OR p_sender_generation IS NULL OR p_sender_generation < 1
     OR p_ct IS NULL OR octet_length(p_ct) NOT BETWEEN 62 AND 8192
     OR p_commitment IS NULL OR octet_length(p_commitment) <> 32
     OR p_signature IS NULL OR octet_length(p_signature) <> 64 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT id, sender_id, group_id, erased_at IS NOT NULL,
         epoch, sender_generation, ct, commitment, signature
  INTO v_existing_id, v_existing_sender, v_existing_group, v_existing_erased,
       v_existing_epoch, v_existing_generation, v_existing_ct,
       v_existing_commitment, v_existing_signature
  FROM public.chat_messages WHERE client_id = p_client_id;

  IF FOUND THEN
    IF v_existing_sender <> v_actor OR v_existing_group <> p_group_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_existing_erased THEN
      RETURN public.sealed_chat_message_json(v_existing_id);
    END IF;
    IF v_existing_epoch IS DISTINCT FROM p_epoch
       OR v_existing_generation IS DISTINCT FROM p_sender_generation
       OR v_existing_ct IS DISTINCT FROM p_ct
       OR v_existing_commitment IS DISTINCT FROM p_commitment
       OR v_existing_signature IS DISTINCT FROM p_signature THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    RETURN public.sealed_chat_message_json(v_existing_id);
  END IF;

  PERFORM public.assert_dm_open(p_group_id);

  SELECT rotation_required_at, current_epoch INTO v_rotation_required, v_current_epoch
  FROM public.groups WHERE id = p_group_id;
  IF v_rotation_required IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;
  IF v_current_epoch IS NULL OR v_current_epoch <> p_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_sender_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  IF NOT public.increment_rate_limit('chat_messages', v_actor::text || ':' || p_group_id::text, 30, 60) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_rate_limited';
  END IF;

  PERFORM public.assert_user_contact_allowed(
    v_actor,
    CASE WHEN g.dm_user_a = v_actor THEN g.dm_user_b ELSE g.dm_user_a END
  )
  FROM public.groups g
  WHERE g.id = p_group_id AND g.kind = 'dm';

  SELECT GREATEST(
    clock_timestamp(),
    COALESCE(max(created_at) + interval '1 microsecond', '-infinity'::timestamptz)
  )
  INTO v_created_at
  FROM public.chat_messages
  WHERE group_id = p_group_id;

  INSERT INTO public.chat_messages
    (client_id, group_id, sender_id, epoch, sender_generation, ct, commitment, signature, created_at)
  VALUES
    (p_client_id, p_group_id, v_actor, p_epoch, p_sender_generation, p_ct, p_commitment, p_signature, v_created_at)
  ON CONFLICT (client_id) DO NOTHING
  RETURNING id INTO v_message_id;

  IF v_message_id IS NULL THEN
    SELECT id, sender_id, group_id, erased_at IS NOT NULL,
           epoch, sender_generation, ct, commitment, signature
    INTO v_existing_id, v_existing_sender, v_existing_group, v_existing_erased,
         v_existing_epoch, v_existing_generation, v_existing_ct,
         v_existing_commitment, v_existing_signature
    FROM public.chat_messages WHERE client_id = p_client_id;
    IF v_existing_sender <> v_actor OR v_existing_group <> p_group_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_existing_erased THEN
      RETURN public.sealed_chat_message_json(v_existing_id);
    END IF;
    IF v_existing_epoch IS DISTINCT FROM p_epoch
       OR v_existing_generation IS DISTINCT FROM p_sender_generation
       OR v_existing_ct IS DISTINCT FROM p_ct
       OR v_existing_commitment IS DISTINCT FROM p_commitment
       OR v_existing_signature IS DISTINCT FROM p_signature THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    RETURN public.sealed_chat_message_json(v_existing_id);
  END IF;

  v_result := public.sealed_chat_message_json(v_message_id);

  FOR v_rec IN
    SELECT gm.user_id FROM public.group_members gm
    WHERE gm.group_id = p_group_id AND gm.status = 'accepted'
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE b.blocker_id = gm.user_id AND b.blocked_id = v_actor
      )
    FOR SHARE OF gm
  LOOP
    PERFORM realtime.send(
      jsonb_build_object('group_id', p_group_id, 'message', v_result),
      'sealed_message',
      'user:' || v_rec.user_id::text,
      true
    );
  END LOOP;

  PERFORM realtime.send(
    jsonb_build_object('group_id', p_group_id),
    'chat_activity', 'group:' || p_group_id::text, true
  );

  RETURN v_result;
END;
$$;


ALTER FUNCTION "public"."send_message"("p_client_id" "uuid", "p_group_id" "uuid", "p_epoch" integer, "p_sender_generation" integer, "p_ct" "bytea", "p_commitment" "bytea", "p_signature" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "send_message"("p_client_id" "uuid", "p_group_id" "uuid", "p_epoch" integer, "p_sender_generation" integer, "p_ct" "bytea", "p_commitment" "bytea", "p_signature" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."send_message"("p_client_id" "uuid", "p_group_id" "uuid", "p_epoch" integer, "p_sender_generation" integer, "p_ct" "bytea", "p_commitment" "bytea", "p_signature" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."send_message"("p_client_id" "uuid", "p_group_id" "uuid", "p_epoch" integer, "p_sender_generation" integer, "p_ct" "bytea", "p_commitment" "bytea", "p_signature" "bytea") TO "authenticated";

COMMIT;
