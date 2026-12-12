-- Initial schema of the end-to-end encrypted ledger: groups, membership, invitations, Pix keys and group epochs.

BEGIN;

SET LOCAL check_function_bodies = false;

SELECT pg_catalog.set_config('search_path', '', true);

--
-- Name: group_epochs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."group_epochs" (
    "group_id" "uuid" NOT NULL,
    "epoch" integer NOT NULL,
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "commitment" "bytea" NOT NULL,
    "signature" "bytea" NOT NULL,
    "creator_generation" integer NOT NULL,
    CONSTRAINT "group_epochs_commitment_present" CHECK (("commitment" IS NOT NULL)),
    CONSTRAINT "group_epochs_commitment_size" CHECK ((("commitment" IS NULL) OR ("octet_length"("commitment") = 32))),
    CONSTRAINT "group_epochs_creator_generation_positive" CHECK ((("creator_generation" IS NULL) OR ("creator_generation" >= 1))),
    CONSTRAINT "group_epochs_creator_generation_present" CHECK (("creator_generation" IS NOT NULL)),
    CONSTRAINT "group_epochs_epoch_check" CHECK (("epoch" >= 1)),
    CONSTRAINT "group_epochs_proof_presence" CHECK (((("commitment" IS NULL) AND ("signature" IS NULL) AND ("creator_generation" IS NULL)) OR (("commitment" IS NOT NULL) AND ("signature" IS NOT NULL) AND ("creator_generation" IS NOT NULL)))),
    CONSTRAINT "group_epochs_signature_present" CHECK (("signature" IS NOT NULL)),
    CONSTRAINT "group_epochs_signature_size" CHECK ((("signature" IS NULL) OR ("octet_length"("signature") = 64)))
);


ALTER TABLE "public"."group_epochs" OWNER TO "postgres";

--
-- Name: group_epochs group_epochs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_epochs"
    ADD CONSTRAINT "group_epochs_pkey" PRIMARY KEY ("group_id", "epoch");


--
-- Name: group_epochs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_epochs" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "group_epochs"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_epochs" TO "service_role";


--
-- Name: group_id_reservations; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."group_id_reservations" (
    "group_id" "uuid" NOT NULL,
    "reserved_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."group_id_reservations" OWNER TO "postgres";

--
-- Name: group_id_reservations group_id_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_id_reservations"
    ADD CONSTRAINT "group_id_reservations_pkey" PRIMARY KEY ("group_id");


--
-- Name: group_id_reservations; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_id_reservations" ENABLE ROW LEVEL SECURITY;

--
-- Name: group_invite_links; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."group_invite_links" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "group_id" "uuid" NOT NULL,
    "token" "text" NOT NULL,
    "created_by" "uuid" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "expires_at" timestamp with time zone,
    "max_uses" integer,
    "use_count" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "profile_preview_ct" "bytea",
    "profile_preview_epoch" integer,
    "profile_preview_revision" integer,
    "sealed_keyring" "bytea",
    CONSTRAINT "group_invite_links_active_preview_check" CHECK (((NOT "is_active") OR (("profile_preview_ct" IS NOT NULL) AND ("profile_preview_epoch" IS NOT NULL) AND ("profile_preview_revision" IS NOT NULL)))),
    CONSTRAINT "group_invite_links_inactive_without_keyring" CHECK (("is_active" OR ("sealed_keyring" IS NULL))),
    CONSTRAINT "group_invite_links_max_uses_check" CHECK ((("max_uses" IS NULL) OR ("max_uses" > 0))),
    CONSTRAINT "group_invite_links_profile_preview_tuple_check" CHECK (((("profile_preview_ct" IS NULL) AND ("profile_preview_epoch" IS NULL) AND ("profile_preview_revision" IS NULL)) OR (("profile_preview_ct" IS NOT NULL) AND (("octet_length"("profile_preview_ct") >= 29) AND ("octet_length"("profile_preview_ct") <= 184320)) AND ("profile_preview_epoch" IS NOT NULL) AND ("profile_preview_epoch" >= 1) AND ("profile_preview_revision" IS NOT NULL) AND ("profile_preview_revision" >= 1)))),
    CONSTRAINT "group_invite_links_sealed_keyring_size" CHECK ((("sealed_keyring" IS NULL) OR (("octet_length"("sealed_keyring") >= 1) AND ("octet_length"("sealed_keyring") <= 65536))))
);


ALTER TABLE "public"."group_invite_links" OWNER TO "postgres";

--
-- Name: group_invite_links group_invite_links_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_invite_links"
    ADD CONSTRAINT "group_invite_links_pkey" PRIMARY KEY ("id");


--
-- Name: group_invite_links group_invite_links_token_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_invite_links"
    ADD CONSTRAINT "group_invite_links_token_key" UNIQUE ("token");


--
-- Name: group_invite_links_one_active; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "group_invite_links_one_active" ON "public"."group_invite_links" USING "btree" ("group_id") WHERE "is_active";


--
-- Name: group_invite_links; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_invite_links" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "group_invite_links"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_invite_links" TO "service_role";


--
-- Name: group_member_departures; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."group_member_departures" (
    "group_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "departed_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."group_member_departures" OWNER TO "postgres";

--
-- Name: group_member_departures group_member_departures_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_departures"
    ADD CONSTRAINT "group_member_departures_pkey" PRIMARY KEY ("group_id", "user_id");


--
-- Name: group_member_departures; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_member_departures" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "group_member_departures"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_member_departures" TO "service_role";


--
-- Name: group_member_exclusions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."group_member_exclusions" (
    "group_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "excluded_by" "uuid" NOT NULL,
    "excluded_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."group_member_exclusions" OWNER TO "postgres";

--
-- Name: group_member_exclusions group_member_exclusions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_exclusions"
    ADD CONSTRAINT "group_member_exclusions_pkey" PRIMARY KEY ("group_id", "user_id");


--
-- Name: group_member_exclusions; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_member_exclusions" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "group_member_exclusions"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_member_exclusions" TO "service_role";


--
-- Name: group_member_pix; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."group_member_pix" (
    "group_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "epoch" integer NOT NULL,
    "ct" "bytea" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "group_member_pix_ct_bounds" CHECK ((("octet_length"("ct") >= 1) AND ("octet_length"("ct") <= 1024)))
);


ALTER TABLE "public"."group_member_pix" OWNER TO "postgres";

--
-- Name: group_member_pix group_member_pix_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_pix"
    ADD CONSTRAINT "group_member_pix_pkey" PRIMARY KEY ("group_id", "user_id");


--
-- Name: group_member_pix; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_member_pix" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "group_member_pix"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_member_pix" TO "service_role";


--
-- Name: group_members; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."group_members" (
    "group_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "status" "public"."member_status" DEFAULT 'invited'::"public"."member_status" NOT NULL,
    "invited_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "accepted_at" timestamp with time zone,
    "archived_at" timestamp with time zone,
    CONSTRAINT "group_members_archived_requires_accepted" CHECK ((("archived_at" IS NULL) OR ("status" = 'accepted'::"public"."member_status")))
);


ALTER TABLE "public"."group_members" OWNER TO "postgres";

--
-- Name: group_members group_members_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_pkey" PRIMARY KEY ("group_id", "user_id");


--
-- Name: group_members_user_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "group_members_user_idx" ON "public"."group_members" USING "btree" ("user_id") WHERE ("status" = 'accepted'::"public"."member_status");


--
-- Name: group_members; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_members" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "group_members"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_members" TO "service_role";


--
-- Name: groups; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."groups" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "kind" "public"."group_kind" DEFAULT 'group'::"public"."group_kind" NOT NULL,
    "creator_id" "uuid" NOT NULL,
    "dm_user_a" "uuid",
    "dm_user_b" "uuid",
    "ledger_version" bigint DEFAULT 0 NOT NULL,
    "financial_history_shared_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "current_epoch" integer NOT NULL,
    "rotation_required_at" timestamp with time zone,
    "dm_closed_at" timestamp with time zone,
    "profile_ct" "bytea",
    "profile_epoch" integer,
    "profile_revision" integer,
    "profile_photo_id" "uuid",
    "profile_photo_ct" "bytea",
    "profile_create_digest" "bytea",
    CONSTRAINT "groups_check1" CHECK (((("kind" = 'group'::"public"."group_kind") AND ("dm_user_a" IS NULL) AND ("dm_user_b" IS NULL)) OR (("kind" = 'dm'::"public"."group_kind") AND ("dm_user_a" IS NOT NULL) AND ("dm_user_b" IS NOT NULL) AND ("dm_user_a" < "dm_user_b")))),
    CONSTRAINT "groups_closed_dm_unflagged" CHECK ((("dm_closed_at" IS NULL) OR ("rotation_required_at" IS NULL))),
    CONSTRAINT "groups_current_epoch_present" CHECK (("current_epoch" IS NOT NULL)),
    CONSTRAINT "groups_profile_create_digest_check" CHECK (((("profile_ct" IS NULL) AND ("profile_create_digest" IS NULL)) OR (("profile_ct" IS NOT NULL) AND ("profile_create_digest" IS NOT NULL) AND ("octet_length"("profile_create_digest") = 32)))),
    CONSTRAINT "groups_profile_presence_check" CHECK (((("kind" = 'dm'::"public"."group_kind") AND ("profile_ct" IS NULL) AND ("profile_epoch" IS NULL) AND ("profile_revision" IS NULL) AND ("profile_photo_id" IS NULL) AND ("profile_photo_ct" IS NULL)) OR (("kind" = 'group'::"public"."group_kind") AND ("profile_ct" IS NOT NULL) AND ("profile_epoch" IS NOT NULL) AND ("profile_revision" IS NOT NULL)))),
    CONSTRAINT "groups_profile_tuple_check" CHECK (((("profile_ct" IS NULL) AND ("profile_epoch" IS NULL) AND ("profile_revision" IS NULL) AND ("profile_photo_id" IS NULL) AND ("profile_photo_ct" IS NULL)) OR (("kind" = 'group'::"public"."group_kind") AND ("profile_ct" IS NOT NULL) AND (("octet_length"("profile_ct") >= 29) AND ("octet_length"("profile_ct") <= 1024)) AND ("profile_epoch" IS NOT NULL) AND ("profile_epoch" >= 1) AND ("profile_revision" IS NOT NULL) AND ("profile_revision" >= 1) AND ((("profile_photo_id" IS NULL) AND ("profile_photo_ct" IS NULL)) OR (("profile_photo_id" IS NOT NULL) AND ("profile_photo_ct" IS NOT NULL) AND (("octet_length"("profile_photo_ct") >= 29) AND ("octet_length"("profile_photo_ct") <= 131100)))))))
);


ALTER TABLE "public"."groups" OWNER TO "postgres";

--
-- Name: groups groups_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."groups"
    ADD CONSTRAINT "groups_pkey" PRIMARY KEY ("id");


--
-- Name: groups_active_dm_pair_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "groups_active_dm_pair_idx" ON "public"."groups" USING "btree" ("dm_user_a", "dm_user_b") WHERE (("kind" = 'dm'::"public"."group_kind") AND ("dm_closed_at" IS NULL));


--
-- Name: groups; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."groups" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "groups"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."groups" TO "service_role";


--
-- Name: group_epochs group_epochs_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_epochs"
    ADD CONSTRAINT "group_epochs_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id");


--
-- Name: group_epochs group_epochs_creator_key_fk; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_epochs"
    ADD CONSTRAINT "group_epochs_creator_key_fk" FOREIGN KEY ("created_by", "creator_generation") REFERENCES "public"."account_keys"("user_id", "generation");


--
-- Name: group_epochs group_epochs_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_epochs"
    ADD CONSTRAINT "group_epochs_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: group_invite_links group_invite_links_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_invite_links"
    ADD CONSTRAINT "group_invite_links_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id");


--
-- Name: group_invite_links group_invite_links_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_invite_links"
    ADD CONSTRAINT "group_invite_links_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: group_member_departures group_member_departures_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_departures"
    ADD CONSTRAINT "group_member_departures_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: group_member_departures group_member_departures_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_departures"
    ADD CONSTRAINT "group_member_departures_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: group_member_exclusions group_member_exclusions_excluded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_exclusions"
    ADD CONSTRAINT "group_member_exclusions_excluded_by_fkey" FOREIGN KEY ("excluded_by") REFERENCES "public"."users"("id");


--
-- Name: group_member_exclusions group_member_exclusions_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_exclusions"
    ADD CONSTRAINT "group_member_exclusions_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: group_member_exclusions group_member_exclusions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_exclusions"
    ADD CONSTRAINT "group_member_exclusions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: group_member_pix group_member_pix_group_id_epoch_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_pix"
    ADD CONSTRAINT "group_member_pix_group_id_epoch_fkey" FOREIGN KEY ("group_id", "epoch") REFERENCES "public"."group_epochs"("group_id", "epoch") ON DELETE CASCADE;


--
-- Name: group_member_pix group_member_pix_group_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_pix"
    ADD CONSTRAINT "group_member_pix_group_id_user_id_fkey" FOREIGN KEY ("group_id", "user_id") REFERENCES "public"."group_members"("group_id", "user_id") ON DELETE CASCADE;


--
-- Name: group_members group_members_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: group_members group_members_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id");


--
-- Name: group_members group_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: groups groups_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."groups"
    ADD CONSTRAINT "groups_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "public"."users"("id");


--
-- Name: groups groups_current_epoch_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."groups"
    ADD CONSTRAINT "groups_current_epoch_fkey" FOREIGN KEY ("id", "current_epoch") REFERENCES "public"."group_epochs"("group_id", "epoch") DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups groups_dm_user_a_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."groups"
    ADD CONSTRAINT "groups_dm_user_a_fkey" FOREIGN KEY ("dm_user_a") REFERENCES "public"."users"("id");


--
-- Name: groups groups_dm_user_b_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."groups"
    ADD CONSTRAINT "groups_dm_user_b_fkey" FOREIGN KEY ("dm_user_b") REFERENCES "public"."users"("id");


--
-- Name: groups groups_profile_epoch_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."groups"
    ADD CONSTRAINT "groups_profile_epoch_fkey" FOREIGN KEY ("id", "profile_epoch") REFERENCES "public"."group_epochs"("group_id", "epoch") DEFERRABLE INITIALLY DEFERRED;


--
-- Name: retire_ledger_guest_tokens_on_epoch_change(); Type: FUNCTION; Schema: guest_credentials; Owner: postgres
--

CREATE FUNCTION "guest_credentials"."retire_ledger_guest_tokens_on_epoch_change"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  UPDATE guest_credentials.ledger_claim_tokens t
  SET revoked_at = clock_timestamp(), sealed_keyring = NULL, sealed_preview = NULL
  FROM public.ledger_guests g
  WHERE t.guest_id = g.id AND g.group_id = NEW.id AND t.revoked_at IS NULL;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "guest_credentials"."retire_ledger_guest_tokens_on_epoch_change"() OWNER TO "postgres";

--
-- Name: FUNCTION "retire_ledger_guest_tokens_on_epoch_change"(); Type: ACL; Schema: guest_credentials; Owner: postgres
--

REVOKE ALL ON FUNCTION "guest_credentials"."retire_ledger_guest_tokens_on_epoch_change"() FROM PUBLIC;


--
-- Name: accept_invitation("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."accept_invitation"("p_group_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_status public.member_status;
  v_ledger_version bigint;
  v_event_id bigint;
  v_invited_by uuid;
  v_creator uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = p_group_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  SELECT status, invited_by INTO v_status, v_invited_by FROM public.group_members
  WHERE group_id = p_group_id AND user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND OR v_status <> 'invited' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_invited';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, v_invited_by);

  SELECT creator_id INTO v_creator FROM public.groups WHERE id = p_group_id;
  PERFORM public.assert_user_contact_allowed(v_actor, v_creator);

  UPDATE public.group_members
  SET status = 'accepted', accepted_at = now()
  WHERE group_id = p_group_id AND user_id = v_actor;

  UPDATE public.groups
  SET financial_history_shared_at = now()
  WHERE id = p_group_id
    AND financial_history_shared_at IS NULL
    AND (EXISTS (SELECT 1 FROM public.ledger_expenses WHERE group_id = p_group_id)
         OR EXISTS (SELECT 1 FROM public.ledger_settlements WHERE group_id = p_group_id));

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_ledger_event(
    p_group_id,
    'member_joined',
    v_actor,
    p_subject_user_id => v_actor,
    p_payload => '{}'::jsonb
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);
  IF v_invited_by IS NOT NULL THEN
    PERFORM public.broadcast_user(v_invited_by, p_group_id);
  END IF;

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;


ALTER FUNCTION "public"."accept_invitation"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "accept_invitation"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."accept_invitation"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."accept_invitation"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."accept_invitation"("p_group_id" "uuid") TO "authenticated";


--
-- Name: append_group_membership_fact(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."append_group_membership_fact"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_seq bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_seq := public.next_ledger_seq(NEW.group_id);
    IF v_seq IS NULL THEN RETURN NULL; END IF;
    INSERT INTO public.ledger_membership_facts (group_id, seq, user_id, change)
    VALUES (NEW.group_id, v_seq, NEW.user_id, NEW.status::text);
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.status <> OLD.status THEN
      v_seq := public.next_ledger_seq(NEW.group_id);
      IF v_seq IS NULL THEN RETURN NULL; END IF;
      INSERT INTO public.ledger_membership_facts (group_id, seq, user_id, change)
      VALUES (NEW.group_id, v_seq, NEW.user_id, NEW.status::text);
    END IF;
  ELSE
    v_seq := public.next_ledger_seq(OLD.group_id);
    IF v_seq IS NULL THEN RETURN NULL; END IF;
    INSERT INTO public.ledger_membership_facts (group_id, seq, user_id, change)
    VALUES (OLD.group_id, v_seq, OLD.user_id, 'departed');
  END IF;
  RETURN NULL;
END;
$$;


ALTER FUNCTION "public"."append_group_membership_fact"() OWNER TO "postgres";

--
-- Name: FUNCTION "append_group_membership_fact"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_group_membership_fact"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_group_membership_fact"() TO "service_role";


--
-- Name: archive_group("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."archive_group"("p_group_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_archived_at timestamptz;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  UPDATE public.group_members
  SET archived_at = COALESCE(archived_at, now())
  WHERE group_id = p_group_id AND user_id = v_actor
  RETURNING archived_at INTO v_archived_at;

  PERFORM public.broadcast_user(v_actor, p_group_id);

  RETURN jsonb_build_object('groupId', p_group_id, 'archivedAt', to_jsonb(v_archived_at));
END;
$$;


ALTER FUNCTION "public"."archive_group"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "archive_group"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."archive_group"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."archive_group"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."archive_group"("p_group_id" "uuid") TO "authenticated";


--
-- Name: assert_member("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."assert_member"("p_group_id" "uuid", "p_user_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group_id AND user_id = p_user_id AND status = 'accepted'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
END;
$$;


ALTER FUNCTION "public"."assert_member"("p_group_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "assert_member"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_member"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_member"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: assert_member_or_invited("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."assert_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id AND user_id = p_user_id AND status IN ('invited', 'accepted')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
END;
$$;


ALTER FUNCTION "public"."assert_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "assert_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: broadcast_group("uuid", bigint, bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."broadcast_group"("p_group_id" "uuid", "p_ledger_version" bigint, "p_event_id" bigint) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_room_id uuid;
BEGIN
  PERFORM realtime.send(
    jsonb_build_object(
      'group_id', p_group_id,
      'ledger_version', p_ledger_version,
      'event_id', p_event_id
    ),
    'ledger',
    'group:' || p_group_id::text,
    true
  );

  SELECT r.id INTO v_room_id
  FROM public.group_events e
  JOIN public.assignment_rooms r
    ON r.ledger_expense_id = e.ledger_expense_id
   AND r.status = 'finalized'
  WHERE e.id = p_event_id
    AND e.group_id = p_group_id
    AND e.kind = 'guest_claimed'
  FOR UPDATE OF r;

  IF v_room_id IS NOT NULL THEN
    UPDATE public.assignment_rooms
    SET revision = revision + 1
    WHERE id = v_room_id;
    PERFORM public.broadcast_assignment_room(v_room_id);
  END IF;
END;
$$;


ALTER FUNCTION "public"."broadcast_group"("p_group_id" "uuid", "p_ledger_version" bigint, "p_event_id" bigint) OWNER TO "postgres";

--
-- Name: FUNCTION "broadcast_group"("p_group_id" "uuid", "p_ledger_version" bigint, "p_event_id" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."broadcast_group"("p_group_id" "uuid", "p_ledger_version" bigint, "p_event_id" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."broadcast_group"("p_group_id" "uuid", "p_ledger_version" bigint, "p_event_id" bigint) TO "service_role";


--
-- Name: clear_invite_profile_preview(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."clear_invite_profile_preview"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
  NEW.profile_preview_ct := NULL;
  NEW.profile_preview_epoch := NULL;
  NEW.profile_preview_revision := NULL;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."clear_invite_profile_preview"() OWNER TO "postgres";

--
-- Name: FUNCTION "clear_invite_profile_preview"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."clear_invite_profile_preview"() FROM PUBLIC;


--
-- Name: create_group("uuid", "bytea", "uuid"[], "jsonb", "bytea", "bytea", integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."create_group"("p_group_id" "uuid", "p_profile_ct" "bytea", "p_member_ids" "uuid"[], "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_creator_id uuid;
  v_profile_create_digest bytea;
  v_clean_member_ids uuid[];
  v_group_id uuid;
  v_ledger_version bigint;
  v_event_id bigint;
  v_subject_user_id uuid;
  v_member_count integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_profile_ct IS NULL
     OR octet_length(p_profile_ct) NOT BETWEEN 29 AND 1024 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF cardinality(p_member_ids) > 50 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT u ORDER BY u), ARRAY[]::uuid[])
  INTO v_clean_member_ids
  FROM unnest(COALESCE(p_member_ids, ARRAY[]::uuid[])) AS u
  WHERE u <> v_actor;

  SELECT creator_id, profile_create_digest, ledger_version
    INTO v_creator_id, v_profile_create_digest, v_ledger_version
  FROM public.groups WHERE id = p_group_id;
  IF FOUND THEN
    IF v_creator_id = v_actor
       AND v_profile_create_digest = extensions.digest(p_profile_ct, 'sha256') THEN
      v_event_id := (
        SELECT ev.id
        FROM public.group_events ev
        WHERE ev.group_id = p_group_id
          AND ev.kind = 'member_invited'
          AND ev.actor_id = v_actor
          AND ev.payload->'userIds' = to_jsonb(v_clean_member_ids)
        ORDER BY ev.id
        LIMIT 1
      );
      RETURN jsonb_build_object(
        'groupId', p_group_id,
        'ledgerVersion', v_ledger_version,
        'eventId', v_event_id
      );
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.assert_epoch_proof_creator(v_actor, p_commitment, p_signature, p_creator_generation);

  IF COALESCE(array_length(v_clean_member_ids, 1), 0) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM unnest(v_clean_member_ids) AS target_user_id
      WHERE NOT EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.id = target_user_id AND u.onboarded AND u.deleted_at IS NULL
      )
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
    END IF;
    PERFORM public.assert_user_contact_allowed(v_actor, u)
    FROM unnest(v_clean_member_ids) AS u;

    IF EXISTS (
      SELECT 1 FROM unnest(v_clean_member_ids) AS target_user_id
      WHERE (
        SELECT count(*)
        FROM public.group_members gm
        WHERE gm.user_id = target_user_id
          AND gm.status = 'invited'
          AND gm.invited_by = v_actor
      ) >= 10
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invite_limit';
    END IF;
  END IF;

  IF NOT public.increment_rate_limit('group_creates', v_actor::text, 30, 3600) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_rate_limited';
  END IF;

  PERFORM public.reserve_group_id(p_group_id);

  BEGIN
    INSERT INTO public.groups (
      id, kind, creator_id, current_epoch,
      profile_ct, profile_epoch, profile_revision, profile_create_digest
    )
    VALUES (
      p_group_id, 'group', v_actor, 1,
      p_profile_ct, 1, 1, extensions.digest(p_profile_ct, 'sha256')
    )
    RETURNING id, ledger_version INTO v_group_id, v_ledger_version;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
  VALUES (v_group_id, v_actor, 'accepted', now());

  IF COALESCE(array_length(v_clean_member_ids, 1), 0) > 0 THEN
    INSERT INTO public.group_members (group_id, user_id, status, invited_by)
    SELECT v_group_id, u, 'invited', v_actor
    FROM unnest(v_clean_member_ids) AS u;
  END IF;

  v_member_count := public.assert_keyring_wraps_complete(v_group_id, 1, p_wraps);

  INSERT INTO public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
  VALUES (v_group_id, 1, v_actor, p_commitment, p_signature, p_creator_generation);

  IF public.store_keyring_wraps(v_group_id, v_actor, p_wraps) <> v_member_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  IF COALESCE(array_length(v_clean_member_ids, 1), 0) > 0 THEN
    v_subject_user_id := CASE WHEN array_length(v_clean_member_ids, 1) = 1 THEN v_clean_member_ids[1] ELSE NULL END;
    v_event_id := public.emit_ledger_event(
      v_group_id,
      'member_invited',
      v_actor,
      p_subject_user_id => v_subject_user_id,
      p_payload => jsonb_build_object('userIds', to_jsonb(v_clean_member_ids))
    );
    PERFORM public.broadcast_group(v_group_id, v_ledger_version, v_event_id);
    PERFORM public.broadcast_user(u, v_group_id) FROM unnest(v_clean_member_ids) AS u;
  ELSE
    v_event_id := NULL;
  END IF;

  PERFORM realtime.send(
    jsonb_build_object('group_id', v_group_id),
    'keyring',
    'group:' || v_group_id::text,
    true
  );

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', v_group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = v_group_id AND gm.status = 'invited';

  RETURN jsonb_build_object(
    'groupId', v_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;


ALTER FUNCTION "public"."create_group"("p_group_id" "uuid", "p_profile_ct" "bytea", "p_member_ids" "uuid"[], "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) OWNER TO "postgres";

--
-- Name: FUNCTION "create_group"("p_group_id" "uuid", "p_profile_ct" "bytea", "p_member_ids" "uuid"[], "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."create_group"("p_group_id" "uuid", "p_profile_ct" "bytea", "p_member_ids" "uuid"[], "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_group"("p_group_id" "uuid", "p_profile_ct" "bytea", "p_member_ids" "uuid"[], "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."create_group"("p_group_id" "uuid", "p_profile_ct" "bytea", "p_member_ids" "uuid"[], "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "authenticated";


--
-- Name: create_invite_link("uuid", "bytea", "bytea", integer, integer, timestamp with time zone, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."create_invite_link"("p_group_id" "uuid", "p_sealed_keyring" "bytea", "p_profile_preview_ct" "bytea", "p_profile_epoch" integer, "p_profile_revision" integer, "p_expires_at" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_max_uses" integer DEFAULT NULL::integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_kind public.group_kind;
  v_current_epoch integer;
  v_rotation_required_at timestamptz;
  v_profile_revision integer;
  v_token text;
  v_expires_at timestamptz;
  v_max_uses integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT kind, current_epoch, rotation_required_at, profile_revision
  INTO v_kind, v_current_epoch, v_rotation_required_at, v_profile_revision
  FROM public.groups WHERE id = p_group_id;
  IF v_kind = 'dm' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  IF p_max_uses IS NOT NULL AND p_max_uses <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_current_epoch IS NULL OR p_sealed_keyring IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF octet_length(p_sealed_keyring) < 1 OR octet_length(p_sealed_keyring) > 65536 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_profile_preview_ct IS NULL
     OR octet_length(p_profile_preview_ct) NOT BETWEEN 29 AND 184320
     OR p_profile_epoch IS NULL OR p_profile_epoch < 1
     OR p_profile_revision IS NULL OR p_profile_revision < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_rotation_required_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;

  IF p_profile_epoch <> v_current_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;

  IF v_profile_revision IS DISTINCT FROM p_profile_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND (is_active OR sealed_keyring IS NOT NULL);

  v_token := rtrim(translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_'), '=');

  INSERT INTO public.group_invite_links (
    group_id, token, created_by, is_active, expires_at, max_uses, sealed_keyring,
    profile_preview_ct, profile_preview_epoch, profile_preview_revision
  )
  VALUES (p_group_id, v_token, v_actor, true, p_expires_at, p_max_uses, p_sealed_keyring,
    p_profile_preview_ct, p_profile_epoch, p_profile_revision)
  RETURNING token, expires_at, max_uses INTO v_token, v_expires_at, v_max_uses;

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'token', v_token,
    'expiresAt', to_jsonb(v_expires_at),
    'maxUses', v_max_uses
  );
END;
$$;


ALTER FUNCTION "public"."create_invite_link"("p_group_id" "uuid", "p_sealed_keyring" "bytea", "p_profile_preview_ct" "bytea", "p_profile_epoch" integer, "p_profile_revision" integer, "p_expires_at" timestamp with time zone, "p_max_uses" integer) OWNER TO "postgres";

--
-- Name: FUNCTION "create_invite_link"("p_group_id" "uuid", "p_sealed_keyring" "bytea", "p_profile_preview_ct" "bytea", "p_profile_epoch" integer, "p_profile_revision" integer, "p_expires_at" timestamp with time zone, "p_max_uses" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."create_invite_link"("p_group_id" "uuid", "p_sealed_keyring" "bytea", "p_profile_preview_ct" "bytea", "p_profile_epoch" integer, "p_profile_revision" integer, "p_expires_at" timestamp with time zone, "p_max_uses" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_invite_link"("p_group_id" "uuid", "p_sealed_keyring" "bytea", "p_profile_preview_ct" "bytea", "p_profile_epoch" integer, "p_profile_revision" integer, "p_expires_at" timestamp with time zone, "p_max_uses" integer) TO "authenticated";


--
-- Name: current_user_is_member("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."current_user_is_member"("p_group_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id AND user_id = auth.uid() AND status = 'accepted'
  )
$$;


ALTER FUNCTION "public"."current_user_is_member"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "current_user_is_member"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."current_user_is_member"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_is_member"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."current_user_is_member"("p_group_id" "uuid") TO "authenticated";


--
-- Name: deactivate_invite_link("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."deactivate_invite_link"("p_group_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND (is_active OR sealed_keyring IS NOT NULL);

  RETURN jsonb_build_object('groupId', p_group_id);
END;
$$;


ALTER FUNCTION "public"."deactivate_invite_link"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "deactivate_invite_link"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."deactivate_invite_link"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."deactivate_invite_link"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."deactivate_invite_link"("p_group_id" "uuid") TO "authenticated";


--
-- Name: decline_invitation("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."decline_invitation"("p_group_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_status public.member_status;
  v_invited_by uuid;
  v_kind public.group_kind;
  v_other_user uuid;
  v_ledger_version bigint;
  v_has_money boolean;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = p_group_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  SELECT status, invited_by INTO v_status, v_invited_by FROM public.group_members
  WHERE group_id = p_group_id AND user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND OR v_status <> 'invited' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_invited';
  END IF;

  SELECT kind, ledger_version,
         CASE WHEN dm_user_a = v_actor THEN dm_user_b ELSE dm_user_a END
    INTO v_kind, v_ledger_version, v_other_user
  FROM public.groups WHERE id = p_group_id;

  IF v_kind = 'dm' THEN
    INSERT INTO public.dm_opt_outs (user_id, other_user_id)
    VALUES (v_actor, v_other_user)
    ON CONFLICT DO NOTHING;

    v_has_money := EXISTS (SELECT 1 FROM public.ledger_expenses WHERE group_id = p_group_id)
      OR EXISTS (SELECT 1 FROM public.ledger_settlements WHERE group_id = p_group_id);

    IF NOT v_has_money THEN
      IF v_invited_by IS NOT NULL THEN
        PERFORM public.broadcast_user(v_invited_by, p_group_id);
      END IF;
      DELETE FROM public.groups WHERE id = p_group_id;
      RETURN jsonb_build_object(
        'groupId', p_group_id, 'ledgerVersion', v_ledger_version, 'eventId', NULL::bigint
      );
    END IF;
  END IF;

  IF v_kind <> 'dm' AND NOT public.try_charge_group_departure(p_group_id, v_actor, 'keyring.decline') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'decline_rate_limited';
  END IF;

  DELETE FROM public.group_members WHERE group_id = p_group_id AND user_id = v_actor;

  INSERT INTO public.group_member_departures (group_id, user_id, departed_at)
  VALUES (p_group_id, v_actor, now())
  ON CONFLICT (group_id, user_id) DO UPDATE SET departed_at = EXCLUDED.departed_at;

  DELETE FROM public.keyring_wraps WHERE group_id = p_group_id AND recipient_id = v_actor;

  UPDATE public.group_invite_links
  SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND created_by = v_actor AND (is_active OR sealed_keyring IS NOT NULL);

  UPDATE guest_credentials.ledger_claim_tokens t
  SET revoked_at = clock_timestamp(), sealed_keyring = NULL, sealed_preview = NULL
  FROM public.ledger_guests g
  WHERE t.guest_id = g.id
    AND g.group_id = p_group_id
    AND t.revoked_at IS NULL
    AND (t.created_by = v_actor OR v_kind = 'dm');

  IF v_kind = 'dm' THEN
    UPDATE public.groups SET dm_closed_at = now(), rotation_required_at = NULL WHERE id = p_group_id;
  ELSE
    PERFORM public.flag_group_keyring_rotation(p_group_id);
  END IF;

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, NULL::bigint);
  IF v_invited_by IS NOT NULL THEN
    PERFORM public.broadcast_user(v_invited_by, p_group_id);
  END IF;

  RETURN jsonb_build_object(
    'groupId', p_group_id, 'ledgerVersion', v_ledger_version, 'eventId', NULL::bigint
  );
END;
$$;


ALTER FUNCTION "public"."decline_invitation"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "decline_invitation"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."decline_invitation"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."decline_invitation"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."decline_invitation"("p_group_id" "uuid") TO "authenticated";


--
-- Name: delete_group("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."delete_group"("p_group_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_creator_id uuid;
  v_shared_at timestamptz;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);

  SELECT creator_id INTO v_creator_id FROM public.groups WHERE id = p_group_id;
  IF v_creator_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_creator';
  END IF;

  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT financial_history_shared_at INTO v_shared_at FROM public.groups WHERE id = p_group_id;
  IF v_shared_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_has_history';
  END IF;

  DELETE FROM public.groups WHERE id = p_group_id;

  RETURN jsonb_build_object('groupId', p_group_id);
END;
$$;


ALTER FUNCTION "public"."delete_group"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "delete_group"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."delete_group"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_group"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."delete_group"("p_group_id" "uuid") TO "authenticated";


--
-- Name: get_group_pix("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_group_pix"("p_group_id" "uuid", "p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_current_epoch integer;
  v_row public.group_member_pix%ROWTYPE;
BEGIN
  IF NOT public.increment_rate_limit('pix.generate', v_actor::text, 60, 60) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'pix_rate_limited';
  END IF;

  SELECT current_epoch INTO v_current_epoch FROM public.groups WHERE id = p_group_id;
  IF NOT FOUND OR v_current_epoch IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_not_found';
  END IF;
  PERFORM public.assert_member(p_group_id, v_actor);
  PERFORM public.assert_user_contact_allowed(v_actor, p_user_id);
  IF NOT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group_id AND user_id = p_user_id AND status = 'accepted'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  SELECT * INTO v_row FROM public.group_member_pix WHERE group_id = p_group_id AND user_id = p_user_id;
  -- After a rotation the payee must reseal: the pre-rotation row never reads.
  IF v_row.group_id IS NULL OR v_row.epoch <> v_current_epoch THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('epoch', v_row.epoch, 'ct', v_row.ct);
END;
$$;


ALTER FUNCTION "public"."get_group_pix"("p_group_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "get_group_pix"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_group_pix"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_group_pix"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_group_pix"("p_group_id" "uuid", "p_user_id" "uuid") TO "authenticated";


--
-- Name: get_group_profile_photo("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_group_profile_photo"("p_group_id" "uuid", "p_photo_id" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
BEGIN
  RETURN (
    SELECT E'\\x' || pg_catalog.encode(g.profile_photo_ct, 'hex')
    FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id
    WHERE gm.group_id = p_group_id AND gm.user_id = v_actor
      AND g.kind = 'group' AND g.profile_photo_id = p_photo_id
      AND NOT EXISTS (
        SELECT 1 FROM public.group_member_exclusions e
        WHERE e.group_id = gm.group_id AND e.user_id = v_actor
      )
      AND (
        gm.status = 'accepted'
        OR (
          gm.status = 'invited' AND gm.invited_by IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.user_blocks b
            WHERE (b.blocker_id = v_actor AND b.blocked_id IN (gm.invited_by, g.creator_id))
               OR (b.blocked_id = v_actor AND b.blocker_id IN (gm.invited_by, g.creator_id))
          )
        )
      )
  );
END;
$$;


ALTER FUNCTION "public"."get_group_profile_photo"("p_group_id" "uuid", "p_photo_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "get_group_profile_photo"("p_group_id" "uuid", "p_photo_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_group_profile_photo"("p_group_id" "uuid", "p_photo_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_group_profile_photo"("p_group_id" "uuid", "p_photo_id" "uuid") TO "authenticated";


--
-- Name: get_my_pix(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_my_pix"() RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_ct bytea;
BEGIN
  IF NOT public.increment_rate_limit('pix.generate-self', v_actor::text, 60, 60) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'pix_rate_limited';
  END IF;

  SELECT pix_ct INTO v_ct FROM public.users WHERE id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  RETURN jsonb_build_object('ct', v_ct);
END;
$$;


ALTER FUNCTION "public"."get_my_pix"() OWNER TO "postgres";

--
-- Name: FUNCTION "get_my_pix"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_my_pix"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_pix"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_pix"() TO "authenticated";


--
-- Name: invite_member("uuid", "uuid", "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."invite_member"("p_group_id" "uuid", "p_user_id" "uuid", "p_wraps" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_creator_id uuid;
  v_status member_status;
  v_ledger_version bigint;
  v_event_id bigint;
  v_current_epoch integer;
  v_wrap_count integer;
  v_epoch_count integer;
  v_wrong_recipient integer;
  v_generation_count integer;
  v_unregistered boolean;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);
  PERFORM public.assert_dm_pair_allowed(p_group_id, p_user_id);

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_user_id AND u.onboarded AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  SELECT creator_id, ledger_version INTO v_creator_id, v_ledger_version FROM public.groups WHERE id = p_group_id;

  IF EXISTS (SELECT 1 FROM public.group_member_exclusions WHERE group_id = p_group_id AND user_id = p_user_id) THEN
    IF v_actor = v_creator_id THEN
      DELETE FROM public.group_member_exclusions WHERE group_id = p_group_id AND user_id = p_user_id;
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
    END IF;
  END IF;

  SELECT status INTO v_status FROM public.group_members WHERE group_id = p_group_id AND user_id = p_user_id;
  IF FOUND THEN
    IF v_status = 'accepted' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'already_member';
    ELSIF v_status = 'invited' THEN
      SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;
      RETURN jsonb_build_object(
        'groupId', p_group_id,
        'ledgerVersion', v_ledger_version,
        'eventId', NULL
      );
    END IF;
  END IF;
  PERFORM public.assert_user_contact_allowed(v_actor, p_user_id);

  IF (
    SELECT count(*)
    FROM public.group_members gm
    WHERE gm.user_id = p_user_id
      AND gm.status = 'invited'
      AND gm.invited_by = v_actor
  ) >= 10 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invite_limit';
  END IF;

  IF NOT public.increment_rate_limit('invites_sent', v_actor::text, 100, 3600) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invite_rate_limited';
  END IF;

  SELECT current_epoch INTO v_current_epoch
  FROM public.groups WHERE id = p_group_id;

  IF v_current_epoch IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.account_keys ak
      WHERE ak.user_id = p_user_id AND ak.superseded_at IS NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'recipient_has_no_keys';
    END IF;

    IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' OR jsonb_array_length(p_wraps) < 1 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    BEGIN
      SELECT count(*),
             count(DISTINCT w.epoch),
             count(*) FILTER (WHERE w."recipientId" <> p_user_id),
             count(DISTINCT w."recipientGeneration"),
             bool_or(NOT EXISTS (
               SELECT 1 FROM public.account_keys ak
               WHERE ak.user_id = p_user_id AND ak.generation = w."recipientGeneration"
             ))
        INTO v_wrap_count, v_epoch_count, v_wrong_recipient, v_generation_count, v_unregistered
        FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer);
    EXCEPTION
      WHEN data_exception THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END;

    IF v_wrong_recipient > 0
       OR v_generation_count <> 1
       OR v_unregistered
       OR v_wrap_count <> v_current_epoch
       OR v_epoch_count <> v_current_epoch
       OR EXISTS (
         SELECT 1
         FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer)
         WHERE w.epoch < 1 OR w.epoch > v_current_epoch
       ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
    END IF;
  ELSIF p_wraps IS NOT NULL
        AND jsonb_typeof(p_wraps) = 'array'
        AND jsonb_array_length(p_wraps) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  INSERT INTO public.group_members (group_id, user_id, status, invited_by)
  VALUES (p_group_id, p_user_id, 'invited', v_actor);

  IF v_current_epoch IS NOT NULL THEN
    PERFORM public.store_keyring_wraps(p_group_id, v_actor, p_wraps);
  END IF;

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_ledger_event(
    p_group_id,
    'member_invited',
    v_actor,
    p_subject_user_id => p_user_id,
    p_payload => jsonb_build_object('userIds', jsonb_build_array(p_user_id))
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);
  PERFORM public.broadcast_user(p_user_id, p_group_id);

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;


ALTER FUNCTION "public"."invite_member"("p_group_id" "uuid", "p_user_id" "uuid", "p_wraps" "jsonb") OWNER TO "postgres";

--
-- Name: FUNCTION "invite_member"("p_group_id" "uuid", "p_user_id" "uuid", "p_wraps" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."invite_member"("p_group_id" "uuid", "p_user_id" "uuid", "p_wraps" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."invite_member"("p_group_id" "uuid", "p_user_id" "uuid", "p_wraps" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."invite_member"("p_group_id" "uuid", "p_user_id" "uuid", "p_wraps" "jsonb") TO "authenticated";


--
-- Name: is_member("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."is_member"("p_group_id" "uuid", "p_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.group_members
    WHERE group_id = p_group_id AND user_id = p_user_id AND status = 'accepted'
  )
$$;


ALTER FUNCTION "public"."is_member"("p_group_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "is_member"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."is_member"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_member"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: is_member_or_invited("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."is_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id AND user_id = p_user_id AND status IN ('invited', 'accepted')
  )
$$;


ALTER FUNCTION "public"."is_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "is_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."is_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: join_via_link("text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."join_via_link"("p_token" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_link RECORD;
  v_status public.member_status;
  v_ledger_version bigint;
  v_event_id bigint;
  v_creator uuid;
  v_exhausted boolean;
BEGIN
  v_actor := public.current_user_id();

  IF p_token IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_link';
  END IF;

  SELECT * INTO v_link FROM public.group_invite_links WHERE token = p_token;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_link';
  END IF;

  PERFORM public.lock_group(v_link.group_id);

  SELECT * INTO v_link FROM public.group_invite_links WHERE id = v_link.id FOR UPDATE;

  IF NOT v_link.is_active
     OR (v_link.expires_at IS NOT NULL AND v_link.expires_at <= now())
     OR (v_link.max_uses IS NOT NULL AND v_link.use_count >= v_link.max_uses)
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_link';
  END IF;

  PERFORM public.assert_dm_pair_allowed(v_link.group_id, v_actor);

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = v_link.group_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  SELECT status INTO v_status FROM public.group_members
  WHERE group_id = v_link.group_id AND user_id = v_actor
  FOR UPDATE;

  IF FOUND AND v_status = 'accepted' THEN
    SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = v_link.group_id;
    RETURN jsonb_build_object(
      'groupId', v_link.group_id,
      'ledgerVersion', v_ledger_version,
      'eventId', NULL
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.groups g
    WHERE g.id = v_link.group_id AND g.current_epoch IS NOT NULL
  ) AND NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, v_link.created_by);

  SELECT creator_id INTO v_creator FROM public.groups WHERE id = v_link.group_id;
  PERFORM public.assert_user_contact_allowed(v_actor, v_creator);

  v_exhausted := v_link.max_uses IS NOT NULL AND v_link.use_count + 1 >= v_link.max_uses;

  UPDATE public.group_invite_links
  SET use_count = use_count + 1,
      is_active = is_active AND NOT v_exhausted,
      sealed_keyring = CASE WHEN v_exhausted THEN NULL ELSE sealed_keyring END
  WHERE id = v_link.id;

  IF v_status = 'invited' THEN
    UPDATE public.group_members
    SET status = 'accepted', accepted_at = now()
    WHERE group_id = v_link.group_id AND user_id = v_actor;
  ELSE
    INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
    VALUES (v_link.group_id, v_actor, 'accepted', now());
  END IF;

  UPDATE public.groups
  SET financial_history_shared_at = now()
  WHERE id = v_link.group_id
    AND financial_history_shared_at IS NULL
    AND (EXISTS (SELECT 1 FROM public.ledger_expenses WHERE group_id = v_link.group_id)
         OR EXISTS (SELECT 1 FROM public.ledger_settlements WHERE group_id = v_link.group_id));

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = v_link.group_id;

  v_event_id := public.emit_ledger_event(
    v_link.group_id,
    'member_joined',
    v_actor,
    p_subject_user_id => v_actor,
    p_payload => '{}'::jsonb
  );

  PERFORM public.broadcast_group(v_link.group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'groupId', v_link.group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;


ALTER FUNCTION "public"."join_via_link"("p_token" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "join_via_link"("p_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."join_via_link"("p_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."join_via_link"("p_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."join_via_link"("p_token" "text") TO "authenticated";


--
-- Name: leave_group("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."leave_group"("p_group_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_kind public.group_kind;
  v_ledger_version bigint;
  v_event_id bigint;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT kind INTO v_kind FROM public.groups WHERE id = p_group_id;
  IF v_kind = 'dm' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cannot_leave_dm';
  END IF;

  IF NOT public.try_charge_group_departure(p_group_id, v_actor, 'keyring.departure') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'departure_rate_limited';
  END IF;

  DELETE FROM public.group_members
  WHERE group_id = p_group_id AND user_id = v_actor;

  INSERT INTO public.group_member_departures (group_id, user_id, departed_at)
  VALUES (p_group_id, v_actor, now())
  ON CONFLICT (group_id, user_id)
  DO UPDATE SET departed_at = EXCLUDED.departed_at;

  DELETE FROM public.keyring_wraps
  WHERE group_id = p_group_id AND recipient_id = v_actor;

  UPDATE public.group_invite_links
  SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND created_by = v_actor
    AND (is_active OR sealed_keyring IS NOT NULL);

  PERFORM public.flag_group_keyring_rotation(p_group_id);

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_ledger_event(
    p_group_id,
    'member_left',
    v_actor,
    p_subject_user_id => v_actor,
    p_payload => '{}'::jsonb
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;


ALTER FUNCTION "public"."leave_group"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "leave_group"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."leave_group"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."leave_group"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."leave_group"("p_group_id" "uuid") TO "authenticated";


--
-- Name: lock_group("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."lock_group"("p_group_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_not_found';
  END IF;
END;
$$;


ALTER FUNCTION "public"."lock_group"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "lock_group"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."lock_group"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."lock_group"("p_group_id" "uuid") TO "service_role";


--
-- Name: preview_invite_link("text", smallint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."preview_invite_link"("p_token" "text", "p_preview_version" smallint) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_link RECORD;
  v_group RECORD;
  v_creator_name text;
  v_member_count integer;
  v_invalid jsonb;
BEGIN
  v_invalid := jsonb_build_object(
    'memberCount', NULL,
    'creatorName', NULL,
    'valid', false,
    'groupId', NULL,
    'currentEpoch', NULL,
    'sealedKeyring', NULL,
    'profilePreview', NULL
  );

  IF p_token IS NULL OR p_preview_version IS DISTINCT FROM 1 THEN
    RETURN v_invalid;
  END IF;

  SELECT * INTO v_link FROM public.group_invite_links WHERE token = p_token;
  IF NOT FOUND THEN
    RETURN v_invalid;
  END IF;

  IF NOT (
    v_link.is_active
    AND (v_link.expires_at IS NULL OR v_link.expires_at > now())
    AND (v_link.max_uses IS NULL OR v_link.use_count < v_link.max_uses)
  ) THEN
    IF v_link.sealed_keyring IS NOT NULL THEN
      PERFORM public.lock_group(v_link.group_id);
      UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
      WHERE id = v_link.id AND sealed_keyring IS NOT NULL;
    END IF;
    RETURN v_invalid;
  END IF;

  SELECT * INTO v_group FROM public.groups WHERE id = v_link.group_id;
  IF NOT FOUND THEN
    RETURN v_invalid;
  END IF;

  IF v_group.current_epoch IS NULL
     OR v_link.sealed_keyring IS NULL
     OR v_link.profile_preview_ct IS NULL
     OR v_link.profile_preview_epoch IS NULL
     OR v_link.profile_preview_revision IS NULL THEN
    RETURN v_invalid;
  END IF;

  SELECT name INTO v_creator_name FROM public.users WHERE id = v_link.created_by;
  SELECT count(*)::integer INTO v_member_count
  FROM public.group_members
  WHERE group_id = v_link.group_id AND status = 'accepted';

  RETURN jsonb_build_object(
    'memberCount', v_member_count,
    'creatorName', v_creator_name,
    'valid', true,
    'groupId', v_link.group_id,
    'currentEpoch', v_group.current_epoch,
    'sealedKeyring', v_link.sealed_keyring,
    'profilePreview', jsonb_build_object(
      'epoch', v_link.profile_preview_epoch,
      'revision', v_link.profile_preview_revision,
      'ct', v_link.profile_preview_ct
    )
  );
END;
$$;


ALTER FUNCTION "public"."preview_invite_link"("p_token" "text", "p_preview_version" smallint) OWNER TO "postgres";

--
-- Name: FUNCTION "preview_invite_link"("p_token" "text", "p_preview_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."preview_invite_link"("p_token" "text", "p_preview_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."preview_invite_link"("p_token" "text", "p_preview_version" smallint) TO "anon";
GRANT ALL ON FUNCTION "public"."preview_invite_link"("p_token" "text", "p_preview_version" smallint) TO "authenticated";


--
-- Name: put_group_pix("uuid", integer, "bytea", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."put_group_pix"("p_group_id" "uuid", "p_epoch" integer, "p_ct" "bytea", "p_own_ct" "bytea") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group public.groups%ROWTYPE;
  v_own_ct bytea;
BEGIN
  IF p_ct IS NULL OR octet_length(p_ct) NOT BETWEEN 1 AND 1024
     OR p_own_ct IS NULL OR octet_length(p_own_ct) NOT BETWEEN 1 AND 1024
     OR p_epoch IS NULL OR p_epoch < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);
  SELECT * INTO v_group FROM public.groups WHERE id = p_group_id;
  IF v_group.rotation_required_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;
  IF v_group.current_epoch IS DISTINCT FROM p_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;

  -- put_my_pix holds this row FOR UPDATE while it replaces the key and drops the sharing
  -- rows: a post either waits and sees the new key, or lands first and that transaction drops it.
  SELECT pix_ct INTO v_own_ct FROM public.users WHERE id = v_actor FOR SHARE;
  IF v_own_ct IS DISTINCT FROM p_own_ct THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'pix_changed';
  END IF;

  INSERT INTO public.group_member_pix AS p (group_id, user_id, epoch, ct, updated_at)
    VALUES (p_group_id, v_actor, p_epoch, p_ct, now())
    ON CONFLICT (group_id, user_id) DO UPDATE SET
      epoch = EXCLUDED.epoch, ct = EXCLUDED.ct, updated_at = EXCLUDED.updated_at;
END;
$$;


ALTER FUNCTION "public"."put_group_pix"("p_group_id" "uuid", "p_epoch" integer, "p_ct" "bytea", "p_own_ct" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "put_group_pix"("p_group_id" "uuid", "p_epoch" integer, "p_ct" "bytea", "p_own_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."put_group_pix"("p_group_id" "uuid", "p_epoch" integer, "p_ct" "bytea", "p_own_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."put_group_pix"("p_group_id" "uuid", "p_epoch" integer, "p_ct" "bytea", "p_own_ct" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."put_group_pix"("p_group_id" "uuid", "p_epoch" integer, "p_ct" "bytea", "p_own_ct" "bytea") TO "authenticated";


--
-- Name: put_my_pix("bytea", integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."put_my_pix"("p_ct" "bytea", "p_account_generation" integer) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_changed boolean;
BEGIN
  IF p_ct IS NULL OR octet_length(p_ct) NOT BETWEEN 1 AND 1024
    OR p_account_generation IS NULL OR p_account_generation < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  -- Account-key writers take this lock before they supersede a generation, so the
  -- active check below is final for this transaction.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));

  SELECT pix_ct IS DISTINCT FROM p_ct INTO v_changed FROM public.users WHERE id = v_actor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_account_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  UPDATE public.users SET pix_ct = p_ct, updated_at = now() WHERE id = v_actor;
  -- A changed own key invalidates every sealed sharing row in the same
  -- transaction so no group keeps displaying the previous key.
  IF v_changed THEN
    DELETE FROM public.group_member_pix WHERE user_id = v_actor;
  END IF;
END;
$$;


ALTER FUNCTION "public"."put_my_pix"("p_ct" "bytea", "p_account_generation" integer) OWNER TO "postgres";

--
-- Name: FUNCTION "put_my_pix"("p_ct" "bytea", "p_account_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."put_my_pix"("p_ct" "bytea", "p_account_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."put_my_pix"("p_ct" "bytea", "p_account_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."put_my_pix"("p_ct" "bytea", "p_account_generation" integer) TO "authenticated";


--
-- Name: remove_member("uuid", "uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."remove_member"("p_group_id" "uuid", "p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_creator_id uuid;
  v_kind public.group_kind;
  v_ledger_version bigint;
  v_event_id bigint;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);

  SELECT creator_id, kind INTO v_creator_id, v_kind FROM public.groups WHERE id = p_group_id;
  IF v_creator_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_creator';
  END IF;

  PERFORM public.assert_member(p_group_id, v_actor);

  IF p_user_id = v_creator_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM 1 FROM public.group_members
  WHERE group_id = p_group_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  IF v_kind = 'dm' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cannot_leave_dm';
  END IF;

  IF NOT public.try_charge_group_departure(p_group_id, v_actor, 'keyring.departure') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'departure_rate_limited';
  END IF;

  DELETE FROM public.group_members
  WHERE group_id = p_group_id AND user_id = p_user_id;

  INSERT INTO public.group_member_exclusions (group_id, user_id, excluded_by, excluded_at)
  VALUES (p_group_id, p_user_id, v_actor, now())
  ON CONFLICT (group_id, user_id)
  DO UPDATE SET excluded_by = EXCLUDED.excluded_by,
                excluded_at = EXCLUDED.excluded_at;

  INSERT INTO public.group_member_departures (group_id, user_id, departed_at)
  VALUES (p_group_id, p_user_id, now())
  ON CONFLICT (group_id, user_id)
  DO UPDATE SET departed_at = EXCLUDED.departed_at;

  DELETE FROM public.keyring_wraps
  WHERE group_id = p_group_id AND recipient_id = p_user_id;

  UPDATE public.group_invite_links
  SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND created_by = p_user_id
    AND (is_active OR sealed_keyring IS NOT NULL);

  PERFORM public.flag_group_keyring_rotation(p_group_id);

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_ledger_event(
    p_group_id,
    'member_removed',
    v_actor,
    p_subject_user_id => p_user_id,
    p_payload => '{}'::jsonb
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;


ALTER FUNCTION "public"."remove_member"("p_group_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "remove_member"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."remove_member"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."remove_member"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."remove_member"("p_group_id" "uuid", "p_user_id" "uuid") TO "authenticated";


--
-- Name: reserve_group_id("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."reserve_group_id"("p_group_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  INSERT INTO public.group_id_reservations (group_id) VALUES (p_group_id);
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
END;
$$;


ALTER FUNCTION "public"."reserve_group_id"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "reserve_group_id"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."reserve_group_id"("p_group_id" "uuid") FROM PUBLIC;


--
-- Name: retire_closed_bot_group("uuid", bigint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."retire_closed_bot_group"("p_group_id" "uuid", "p_expected_ledger_version" bigint) RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM public.lock_group(p_group_id);

  -- The caller verifies zero nets from every actor's fold at the expected revision; SQL cannot see amounts.
  IF NOT EXISTS (
    SELECT 1 FROM public.groups g
    JOIN public.group_members gm ON gm.group_id = g.id AND gm.user_id = g.creator_id
    WHERE g.id = p_group_id AND g.ledger_version = p_expected_ledger_version
      AND g.kind = 'group' AND g.current_epoch IS NOT NULL
      AND gm.status = 'accepted' AND gm.archived_at IS NOT NULL
    FOR UPDATE OF gm
  ) OR EXISTS (
    SELECT 1 FROM (
      SELECT user_id FROM public.group_members WHERE group_id = p_group_id
      UNION ALL SELECT user_id FROM public.group_member_departures WHERE group_id = p_group_id
      UNION ALL SELECT user_id FROM public.ledger_membership_facts WHERE group_id = p_group_id
      UNION ALL SELECT author_id FROM public.ledger_expense_versions WHERE group_id = p_group_id
      UNION ALL SELECT author_id FROM public.ledger_settlements WHERE group_id = p_group_id
      UNION ALL SELECT void_author_id FROM public.ledger_settlements WHERE group_id = p_group_id AND void_author_id IS NOT NULL
      UNION ALL SELECT created_by FROM public.group_epochs WHERE group_id = p_group_id
    ) participants
    LEFT JOIN public.users u ON u.id = participants.user_id
    WHERE u.is_bot IS DISTINCT FROM true
  ) OR EXISTS (SELECT 1 FROM public.ledger_guests WHERE group_id = p_group_id) THEN
    RETURN false;
  END IF;

  DELETE FROM public.groups WHERE id = p_group_id;
  RETURN true;
END;
$$;


ALTER FUNCTION "public"."retire_closed_bot_group"("p_group_id" "uuid", "p_expected_ledger_version" bigint) OWNER TO "postgres";

--
-- Name: FUNCTION "retire_closed_bot_group"("p_group_id" "uuid", "p_expected_ledger_version" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."retire_closed_bot_group"("p_group_id" "uuid", "p_expected_ledger_version" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retire_closed_bot_group"("p_group_id" "uuid", "p_expected_ledger_version" bigint) TO "service_role";


--
-- Name: set_group_avatar("uuid", integer, integer, "bytea", "uuid", "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."set_group_avatar"("p_group_id" "uuid", "p_expected_profile_revision" integer, "p_profile_epoch" integer, "p_profile_ct" "bytea", "p_photo_id" "uuid" DEFAULT NULL::"uuid", "p_photo_ct" "bytea" DEFAULT NULL::"bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_kind public.group_kind;
  v_current_epoch integer;
  v_rotation_required boolean;
  v_profile_epoch integer;
  v_profile_revision integer;
  v_profile_ct bytea;
  v_profile_photo_id uuid;
  v_profile_photo_ct bytea;
  v_ledger_version bigint;
BEGIN
  IF p_group_id IS NULL
     OR p_expected_profile_revision IS NULL OR p_expected_profile_revision < 1
     OR p_profile_epoch IS NULL OR p_profile_epoch < 1
     OR p_profile_ct IS NULL
     OR octet_length(p_profile_ct) NOT BETWEEN 29 AND 1024
     OR (p_photo_id IS NULL) <> (p_photo_ct IS NULL)
     OR (p_photo_ct IS NOT NULL AND octet_length(p_photo_ct) NOT BETWEEN 29 AND 131100) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT kind, current_epoch, rotation_required_at IS NOT NULL,
         profile_epoch, profile_revision, profile_ct,
         profile_photo_id, profile_photo_ct, ledger_version
    INTO v_kind, v_current_epoch, v_rotation_required,
         v_profile_epoch, v_profile_revision, v_profile_ct,
         v_profile_photo_id, v_profile_photo_ct, v_ledger_version
  FROM public.groups WHERE id = p_group_id;

  IF v_kind = 'dm' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  IF v_profile_revision = p_expected_profile_revision + 1
     AND v_profile_ct IS NOT DISTINCT FROM p_profile_ct
     AND v_profile_epoch IS NOT DISTINCT FROM p_profile_epoch
     AND v_profile_photo_id IS NOT DISTINCT FROM p_photo_id
     AND v_profile_photo_ct IS NOT DISTINCT FROM p_photo_ct THEN
    RETURN jsonb_build_object(
      'groupId', p_group_id,
      'ledgerVersion', v_ledger_version,
      'profileRevision', v_profile_revision
    );
  END IF;

  IF v_rotation_required THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;

  IF v_current_epoch IS NULL OR v_current_epoch <> p_profile_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;

  IF v_profile_revision IS DISTINCT FROM p_expected_profile_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  UPDATE public.groups
  SET profile_ct = p_profile_ct,
      profile_epoch = p_profile_epoch,
      profile_revision = p_expected_profile_revision + 1,
      profile_photo_id = p_photo_id,
      profile_photo_ct = p_photo_ct,
      ledger_version = ledger_version + 1
  WHERE id = p_group_id
  RETURNING ledger_version, profile_revision INTO v_ledger_version, v_profile_revision;

  PERFORM public.broadcast_group(
    p_group_id,
    v_ledger_version,
    COALESCE((
      SELECT max(ev.id) FROM public.group_events ev WHERE ev.group_id = p_group_id
    ), 0)
  );

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'profileRevision', v_profile_revision
  );
END;
$$;


ALTER FUNCTION "public"."set_group_avatar"("p_group_id" "uuid", "p_expected_profile_revision" integer, "p_profile_epoch" integer, "p_profile_ct" "bytea", "p_photo_id" "uuid", "p_photo_ct" "bytea") OWNER TO "postgres";

--
-- Name: FUNCTION "set_group_avatar"("p_group_id" "uuid", "p_expected_profile_revision" integer, "p_profile_epoch" integer, "p_profile_ct" "bytea", "p_photo_id" "uuid", "p_photo_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."set_group_avatar"("p_group_id" "uuid", "p_expected_profile_revision" integer, "p_profile_epoch" integer, "p_profile_ct" "bytea", "p_photo_id" "uuid", "p_photo_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_group_avatar"("p_group_id" "uuid", "p_expected_profile_revision" integer, "p_profile_epoch" integer, "p_profile_ct" "bytea", "p_photo_id" "uuid", "p_photo_ct" "bytea") TO "authenticated";


--
-- Name: try_charge_group_departure("uuid", "uuid", "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."try_charge_group_departure"("p_group_id" "uuid", "p_actor" "uuid", "p_bucket" "text") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF p_group_id IS NULL OR p_actor IS NULL
     OR p_bucket IS NULL OR p_bucket NOT IN ('keyring.departure', 'keyring.decline') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.groups
    WHERE id = p_group_id AND rotation_required_at IS NOT NULL
  ) THEN
    RETURN true;
  END IF;

  RETURN public.increment_rate_limit(p_bucket, p_actor::text, 12, 86400);
END;
$$;


ALTER FUNCTION "public"."try_charge_group_departure"("p_group_id" "uuid", "p_actor" "uuid", "p_bucket" "text") OWNER TO "postgres";

--
-- Name: FUNCTION "try_charge_group_departure"("p_group_id" "uuid", "p_actor" "uuid", "p_bucket" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."try_charge_group_departure"("p_group_id" "uuid", "p_actor" "uuid", "p_bucket" "text") FROM PUBLIC;


--
-- Name: unarchive_group("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."unarchive_group"("p_group_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.assert_member(p_group_id, v_actor);

  UPDATE public.group_members
  SET archived_at = NULL
  WHERE group_id = p_group_id AND user_id = v_actor;

  PERFORM public.broadcast_user(v_actor, p_group_id);

  RETURN jsonb_build_object('groupId', p_group_id, 'archivedAt', NULL);
END;
$$;


ALTER FUNCTION "public"."unarchive_group"("p_group_id" "uuid") OWNER TO "postgres";

--
-- Name: FUNCTION "unarchive_group"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."unarchive_group"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."unarchive_group"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."unarchive_group"("p_group_id" "uuid") TO "authenticated";


--
-- Name: group_invite_links clear_invite_profile_preview; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER "clear_invite_profile_preview" BEFORE UPDATE ON "public"."group_invite_links" FOR EACH ROW WHEN ((("new"."sealed_keyring" IS NULL) OR (NOT "new"."is_active"))) EXECUTE FUNCTION "public"."clear_invite_profile_preview"();


--
-- Name: group_members group_members_append_ledger_fact; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER "group_members_append_ledger_fact" AFTER INSERT OR DELETE OR UPDATE OF "status" ON "public"."group_members" FOR EACH ROW EXECUTE FUNCTION "public"."append_group_membership_fact"();


--
-- Name: groups retire_ledger_guest_tokens_on_epoch_change; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER "retire_ledger_guest_tokens_on_epoch_change" AFTER UPDATE OF "current_epoch", "rotation_required_at" ON "public"."groups" FOR EACH ROW WHEN ((("old"."current_epoch" IS DISTINCT FROM "new"."current_epoch") OR (("old"."rotation_required_at" IS NULL) AND ("new"."rotation_required_at" IS NOT NULL)))) EXECUTE FUNCTION "guest_credentials"."retire_ledger_guest_tokens_on_epoch_change"();

COMMIT;
