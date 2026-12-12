-- Initial schema of the end-to-end encrypted ledger.

BEGIN;

SET LOCAL check_function_bodies = false;

SELECT pg_catalog.set_config('search_path', '', true);

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role;

--
-- Name: guest_credentials; Type: SCHEMA; Schema: -; Owner: postgres
--

CREATE SCHEMA "guest_credentials";


ALTER SCHEMA "guest_credentials" OWNER TO "postgres";

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: pg_database_owner
--



ALTER SCHEMA "public" OWNER TO "pg_database_owner";

--
-- Name: SCHEMA "public"; Type: COMMENT; Schema: -; Owner: pg_database_owner
--

COMMENT ON SCHEMA "public" IS 'standard public schema';


--
-- Name: event_kind; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE "public"."event_kind" AS ENUM (
    'expense_created',
    'expense_edited',
    'expense_deleted',
    'expense_restored',
    'settlement_recorded',
    'settlement_voided',
    'member_invited',
    'member_joined',
    'member_left',
    'member_removed',
    'guest_claimed',
    'nudge',
    'assignment_room_opened'
);


ALTER TYPE "public"."event_kind" OWNER TO "postgres";

--
-- Name: expense_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE "public"."expense_status" AS ENUM (
    'active',
    'deleted'
);


ALTER TYPE "public"."expense_status" OWNER TO "postgres";

--
-- Name: group_kind; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE "public"."group_kind" AS ENUM (
    'group',
    'dm'
);


ALTER TYPE "public"."group_kind" OWNER TO "postgres";

--
-- Name: member_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE "public"."member_status" AS ENUM (
    'invited',
    'accepted'
);


ALTER TYPE "public"."member_status" OWNER TO "postgres";

--
-- Name: participant_kind; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE "public"."participant_kind" AS ENUM (
    'user',
    'guest'
);


ALTER TYPE "public"."participant_kind" OWNER TO "postgres";

--
-- Name: report_reason; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE "public"."report_reason" AS ENUM (
    'assedio',
    'discurso_de_odio',
    'ameaca_ou_violencia',
    'conteudo_sexual',
    'golpe_ou_spam',
    'outro'
);


ALTER TYPE "public"."report_reason" OWNER TO "postgres";

--
-- Name: report_status; Type: TYPE; Schema: public; Owner: postgres
--

CREATE TYPE "public"."report_status" AS ENUM (
    'open',
    'resolved',
    'dismissed'
);


ALTER TYPE "public"."report_status" OWNER TO "postgres";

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

SET default_table_access_method = "heap";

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
-- Name: assert_epoch_proof_creator("uuid", "bytea", "bytea", integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."assert_epoch_proof_creator"("p_actor" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_active_generation integer;
BEGIN
  IF octet_length(p_commitment) IS DISTINCT FROM 32
     OR octet_length(p_signature) IS DISTINCT FROM 64
     OR p_creator_generation IS NULL
     OR p_creator_generation < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT ak.generation INTO v_active_generation
  FROM public.account_keys ak
  WHERE ak.user_id = p_actor AND ak.superseded_at IS NULL;

  IF v_active_generation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  IF v_active_generation <> p_creator_generation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;
END;
$$;


ALTER FUNCTION "public"."assert_epoch_proof_creator"("p_actor" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) OWNER TO "postgres";

--
-- Name: assert_keyring_wraps_complete("uuid", integer, "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."assert_keyring_wraps_complete"("p_group_id" "uuid", "p_epoch" integer, "p_wraps" "jsonb") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_missing_keys integer;
  v_wrap_count integer;
  v_recipient_count integer;
  v_matched integer;
  v_uncovered integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_epoch IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' OR jsonb_array_length(p_wraps) < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT count(*) INTO v_missing_keys
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id
    AND gm.status IN ('invited', 'accepted')
    AND NOT EXISTS (
      SELECT 1 FROM public.account_keys ak
      WHERE ak.user_id = gm.user_id AND ak.superseded_at IS NULL
    );
  IF v_missing_keys > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'recipient_has_no_keys';
  END IF;

  BEGIN
    SELECT count(*), count(DISTINCT w."recipientId") INTO v_wrap_count, v_recipient_count
    FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer);

    SELECT count(*) INTO v_matched
    FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer)
    WHERE w.epoch = p_epoch
      AND EXISTS (
        SELECT 1
        FROM public.group_members gm
        JOIN public.account_keys ak ON ak.user_id = gm.user_id
        WHERE gm.group_id = p_group_id
          AND gm.status IN ('invited', 'accepted')
          AND gm.user_id = w."recipientId"
          AND ak.generation = w."recipientGeneration"
          AND ak.superseded_at IS NULL
      );

    SELECT count(*) INTO v_uncovered
    FROM public.group_members gm
    JOIN public.account_keys ak ON ak.user_id = gm.user_id AND ak.superseded_at IS NULL
    WHERE gm.group_id = p_group_id
      AND gm.status IN ('invited', 'accepted')
      AND (gm.user_id = v_actor OR ak.generation = 1 OR ak.endorsement IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1
        FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer)
        WHERE w.epoch = p_epoch
          AND w."recipientId" = gm.user_id
          AND w."recipientGeneration" = ak.generation
      );
  EXCEPTION
    WHEN data_exception THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  IF v_wrap_count <> v_recipient_count
     OR v_matched <> v_wrap_count
     OR v_uncovered > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  RETURN v_wrap_count;
END;
$$;


ALTER FUNCTION "public"."assert_keyring_wraps_complete"("p_group_id" "uuid", "p_epoch" integer, "p_wraps" "jsonb") OWNER TO "postgres";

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
-- Name: cancel_vendor_charge("uuid", smallint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."cancel_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_row public.vendor_charges%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_wire_version IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unsupported_schema';
  END IF;
  IF p_charge_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'charge_not_found';
  END IF;

  SELECT * INTO v_row
  FROM public.vendor_charges
  WHERE id = p_charge_id
  FOR UPDATE;

  IF NOT FOUND OR v_row.user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'charge_not_found';
  END IF;

  -- Clear rows are never rewritten by the sealed RPCs.
  IF v_row.ct IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_row.status = 'cancelled' THEN
    RETURN;
  END IF;

  IF v_row.status = 'received' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'charge_already_received';
  END IF;

  UPDATE public.vendor_charges
  SET status = 'cancelled'
  WHERE id = p_charge_id AND user_id = v_actor AND status = 'pending'
    AND ct IS NOT NULL;
END;
$$;


ALTER FUNCTION "public"."cancel_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) OWNER TO "postgres";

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
-- Name: claim_push_subscription("uuid", "text", "bytea", "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."claim_push_subscription"("p_user_id" "uuid", "p_channel" "text", "p_endpoint_digest" "bytea", "p_subscription_encrypted" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_previous_owner uuid;
  v_id uuid;
  v_deleted_at timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_endpoint_digest IS NULL OR length(p_subscription_encrypted) = 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF p_channel NOT IN ('web', 'fcm') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  SELECT deleted_at INTO v_deleted_at FROM public.users WHERE id = p_user_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  IF v_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'account_deleted';
  END IF;
  SELECT user_id INTO v_previous_owner FROM public.push_subscriptions
  WHERE endpoint_digest = p_endpoint_digest;
  INSERT INTO public.push_subscriptions(user_id, channel, endpoint_digest, subscription_encrypted)
  VALUES (p_user_id, p_channel, p_endpoint_digest, p_subscription_encrypted)
  ON CONFLICT (endpoint_digest) DO UPDATE
  SET user_id = EXCLUDED.user_id, channel = EXCLUDED.channel,
      subscription_encrypted = EXCLUDED.subscription_encrypted, updated_at = now()
  RETURNING id INTO v_id;
  -- One account keeps only its 10 most recently updated devices; without
  -- this, every distinct digest becomes a permanent row.
  DELETE FROM public.push_subscriptions
  WHERE user_id = p_user_id
    AND id IN (
      SELECT id FROM public.push_subscriptions
      WHERE user_id = p_user_id
      ORDER BY updated_at DESC, id DESC
      OFFSET 10
    );
  RETURN jsonb_build_object('subscriptionId', v_id,
    'transferred', v_previous_owner IS NOT NULL AND v_previous_owner <> p_user_id);
END;
$$;


ALTER FUNCTION "public"."claim_push_subscription"("p_user_id" "uuid", "p_channel" "text", "p_endpoint_digest" "bytea", "p_subscription_encrypted" "text") OWNER TO "postgres";

--
-- Name: cleanup_expired_rate_limit_counters(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."cleanup_expired_rate_limit_counters"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.rate_limit_counters
   WHERE window_start < now() - INTERVAL '24 hours';

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;


ALTER FUNCTION "public"."cleanup_expired_rate_limit_counters"() OWNER TO "postgres";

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
-- Name: confirm_vendor_charge("uuid", smallint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."confirm_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_row public.vendor_charges%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_wire_version IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unsupported_schema';
  END IF;
  IF p_charge_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_row
  FROM public.vendor_charges
  WHERE id = p_charge_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'charge_not_found';
  END IF;

  IF v_row.user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_owner';
  END IF;

  -- Clear rows are never rewritten by the sealed RPCs.
  IF v_row.ct IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_row.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'charge_cancelled';
  END IF;

  IF v_row.status = 'received' THEN
    RETURN public.sealed_vendor_charge_json(v_row);
  END IF;

  UPDATE public.vendor_charges
  SET status = 'received', confirmed_at = now()
  WHERE id = p_charge_id AND user_id = v_actor AND status = 'pending'
    AND ct IS NOT NULL
  RETURNING * INTO v_row;

  RETURN public.sealed_vendor_charge_json(v_row);
END;
$$;


ALTER FUNCTION "public"."confirm_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) OWNER TO "postgres";

--
-- Name: consume_ai_request("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."consume_ai_request"("p_user_id" "uuid") RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_user_id AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'account_deleted' USING ERRCODE = 'P0001';
  END IF;

  RETURN public.increment_rate_limit('ai.daily', p_user_id::text, 200, 86400);
END;
$$;


ALTER FUNCTION "public"."consume_ai_request"("p_user_id" "uuid") OWNER TO "postgres";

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
-- Name: delete_apple_credential("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."delete_apple_credential"("p_user_id" "uuid") RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  DELETE FROM public.apple_sign_in_credentials WHERE user_id = p_user_id;
$$;


ALTER FUNCTION "public"."delete_apple_credential"("p_user_id" "uuid") OWNER TO "postgres";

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
-- Name: discard_my_wraps("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."discard_my_wraps"("p_group_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_generation integer;
BEGIN
  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_actor := public.current_user_id();

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  SELECT ak.generation INTO v_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF v_generation IS NOT NULL THEN
    WITH gone AS (
      DELETE FROM public.keyring_wraps kw
      WHERE kw.group_id = p_group_id
        AND kw.recipient_id = v_actor
        AND kw.recipient_generation = v_generation
      RETURNING kw.created_by
    )
    INSERT INTO public.keyring_discards (group_id, user_id, generation, fulfilled_by)
    SELECT DISTINCT p_group_id, v_actor, v_generation, gw.created_by
    FROM gone gw
    ON CONFLICT DO NOTHING;
  END IF;

  PERFORM realtime.send(
    jsonb_build_object('group_id', p_group_id),
    'keyring',
    'group:' || p_group_id::text,
    true
  );

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', p_group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id AND gm.status = 'invited';
END;
$$;


ALTER FUNCTION "public"."discard_my_wraps"("p_group_id" "uuid") OWNER TO "postgres";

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
-- Name: flag_group_keyring_rotation("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."flag_group_keyring_rotation"("p_group_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.groups g
  SET rotation_required_at = now()
  WHERE g.id = p_group_id
    AND g.current_epoch IS NOT NULL
    AND g.dm_closed_at IS NULL;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  PERFORM realtime.send(
    jsonb_build_object('group_id', p_group_id),
    'keyring',
    'group:' || p_group_id::text,
    true
  );

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', p_group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id AND gm.status = 'invited';
END;
$$;


ALTER FUNCTION "public"."flag_group_keyring_rotation"("p_group_id" "uuid") OWNER TO "postgres";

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
-- Name: fulfill_reshare("uuid", "uuid", integer, "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."fulfill_reshare"("p_group_id" "uuid", "p_user_id" "uuid", "p_generation" integer, "p_wraps" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_active_generation integer;
  v_current_epoch integer;
  v_covered integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_user_id IS NULL OR p_generation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.assert_member(p_group_id, v_actor);

  PERFORM public.lock_group(p_group_id);

  PERFORM public.assert_member(p_group_id, v_actor);

  IF p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = p_group_id
      AND gm.user_id = p_user_id
      AND gm.status IN ('invited', 'accepted')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
  END IF;

  SELECT ak.generation INTO v_active_generation
  FROM public.account_keys ak
  WHERE ak.user_id = p_user_id AND ak.superseded_at IS NULL;

  IF NOT FOUND OR v_active_generation <> p_generation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.keyring_discards kd
    WHERE kd.group_id = p_group_id
      AND kd.user_id = p_user_id
      AND kd.generation = p_generation
      AND kd.fulfilled_by = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  SELECT current_epoch INTO v_current_epoch
  FROM public.groups WHERE id = p_group_id;

  IF v_current_epoch IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.keyring_wraps kw
    WHERE kw.group_id = p_group_id
      AND kw.epoch = v_current_epoch
      AND kw.recipient_id = p_user_id
      AND kw.recipient_generation = p_generation
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'request_obsolete';
  END IF;

  IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_wraps) <> v_current_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  BEGIN
    SELECT count(DISTINCT w.epoch) INTO v_covered
    FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer)
    WHERE w.epoch BETWEEN 1 AND v_current_epoch
      AND w."recipientId" = p_user_id
      AND w."recipientGeneration" = p_generation;
  EXCEPTION
    WHEN data_exception THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  IF v_covered <> v_current_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  PERFORM public.store_keyring_wraps(p_group_id, v_actor, p_wraps);

  PERFORM realtime.send(
    jsonb_build_object('group_id', p_group_id),
    'keyring',
    'group:' || p_group_id::text,
    true
  );

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', p_group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id AND gm.status = 'invited';
END;
$$;


ALTER FUNCTION "public"."fulfill_reshare"("p_group_id" "uuid", "p_user_id" "uuid", "p_generation" integer, "p_wraps" "jsonb") OWNER TO "postgres";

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
-- Name: get_group_keyring_state("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_group_keyring_state"("p_group_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_state record;
  v_members jsonb;
  v_pending jsonb;
  v_my_generation integer;
  v_my_wraps jsonb;
  v_epochs jsonb;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  SELECT current_epoch, rotation_required_at INTO v_state
  FROM public.groups WHERE id = p_group_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'userId', gm.user_id,
        'status', gm.status,
        'generation', ak.generation
      ) ORDER BY gm.user_id
    ),
    '[]'::jsonb
  )
  INTO v_members
  FROM public.group_members gm
  LEFT JOIN public.account_keys ak
    ON ak.user_id = gm.user_id AND ak.superseded_at IS NULL
  WHERE gm.group_id = p_group_id AND gm.status IN ('invited', 'accepted');

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', gm.group_id,
        'userId', gm.user_id,
        'generation', ak.generation
      ) ORDER BY gm.user_id
    ),
    '[]'::jsonb
  )
  INTO v_pending
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id
  JOIN public.account_keys ak
    ON ak.user_id = gm.user_id
   AND ak.superseded_at IS NULL
  WHERE gm.group_id = p_group_id
    AND gm.status IN ('invited', 'accepted')
    AND gm.user_id <> v_actor
    AND g.current_epoch IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.group_members mine
      WHERE mine.group_id = gm.group_id
        AND mine.user_id = v_actor
        AND mine.status = 'accepted'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.keyring_wraps kw
      WHERE kw.group_id = gm.group_id
        AND kw.epoch = g.current_epoch
        AND kw.recipient_id = gm.user_id
        AND kw.recipient_generation = ak.generation
    );

  SELECT ak.generation INTO v_my_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF v_my_generation IS NULL THEN
    v_my_wraps := '[]'::jsonb;
  ELSE
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'epoch', kw.epoch,
          'sealed', '\x' || encode(kw.sealed, 'hex')
        ) ORDER BY kw.epoch
      ),
      '[]'::jsonb
    )
    INTO v_my_wraps
    FROM public.keyring_wraps kw
    WHERE kw.group_id = p_group_id
      AND kw.recipient_id = v_actor
      AND kw.recipient_generation = v_my_generation;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', ge.group_id,
        'epoch', ge.epoch,
        'creatorId', ge.created_by,
        'creatorGeneration', ge.creator_generation,
        'commitment', '\x' || encode(ge.commitment, 'hex'),
        'signature', '\x' || encode(ge.signature, 'hex')
      ) ORDER BY ge.epoch
    ),
    '[]'::jsonb
  )
  INTO v_epochs
  FROM public.group_epochs ge
  WHERE ge.group_id = p_group_id AND ge.commitment IS NOT NULL;

  RETURN jsonb_build_object(
    'currentEpoch', v_state.current_epoch,
    'rotationRequiredAt', v_state.rotation_required_at,
    'members', v_members,
    'pending', v_pending,
    'myWraps', v_my_wraps,
    'epochs', v_epochs
  );
END;
$$;


ALTER FUNCTION "public"."get_group_keyring_state"("p_group_id" "uuid") OWNER TO "postgres";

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
-- Name: get_my_keyring_state(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_my_keyring_state"() RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_generation integer;
  v_groups jsonb;
  v_wraps jsonb;
  v_pending jsonb;
  v_epochs jsonb;
BEGIN
  v_actor := public.current_user_id();

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', g.id,
        'currentEpoch', g.current_epoch,
        'rotationRequiredAt', g.rotation_required_at
      ) ORDER BY g.id
    ),
    '[]'::jsonb
  )
  INTO v_groups
  FROM public.groups g
  JOIN public.group_members gm
    ON gm.group_id = g.id AND gm.user_id = v_actor AND gm.status IN ('invited', 'accepted')
  WHERE g.current_epoch IS NOT NULL;

  SELECT ak.generation INTO v_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF v_generation IS NULL THEN
    v_wraps := '[]'::jsonb;
  ELSE
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'groupId', kw.group_id,
          'epoch', kw.epoch,
          'sealed', '\x' || encode(kw.sealed, 'hex')
        ) ORDER BY kw.group_id, kw.epoch
      ),
      '[]'::jsonb
    )
    INTO v_wraps
    FROM public.keyring_wraps kw
    JOIN public.groups g ON g.id = kw.group_id
    JOIN public.group_members gm
      ON gm.group_id = kw.group_id AND gm.user_id = v_actor AND gm.status IN ('invited', 'accepted')
    WHERE kw.recipient_id = v_actor AND kw.recipient_generation = v_generation;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', gm.group_id,
        'userId', gm.user_id,
        'generation', ak.generation
      ) ORDER BY gm.group_id, gm.user_id
    ),
    '[]'::jsonb
  )
  INTO v_pending
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id
  JOIN public.account_keys ak
    ON ak.user_id = gm.user_id
   AND ak.superseded_at IS NULL
  WHERE g.current_epoch IS NOT NULL
    AND gm.status IN ('invited', 'accepted')
    AND gm.user_id <> v_actor
    AND EXISTS (
      SELECT 1 FROM public.group_members mine
      WHERE mine.group_id = gm.group_id
        AND mine.user_id = v_actor
        AND mine.status = 'accepted'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.keyring_wraps kw
      WHERE kw.group_id = gm.group_id
        AND kw.epoch = g.current_epoch
        AND kw.recipient_id = gm.user_id
        AND kw.recipient_generation = ak.generation
    );

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', ge.group_id,
        'epoch', ge.epoch,
        'creatorId', ge.created_by,
        'creatorGeneration', ge.creator_generation,
        'commitment', '\x' || encode(ge.commitment, 'hex'),
        'signature', '\x' || encode(ge.signature, 'hex')
      ) ORDER BY ge.group_id, ge.epoch
    ),
    '[]'::jsonb
  )
  INTO v_epochs
  FROM public.group_epochs ge
  JOIN public.group_members gm
    ON gm.group_id = ge.group_id
   AND gm.user_id = v_actor
   AND gm.status IN ('invited', 'accepted')
  WHERE ge.commitment IS NOT NULL;

  RETURN jsonb_build_object(
    'groups', v_groups,
    'wraps', v_wraps,
    'pending', v_pending,
    'epochs', v_epochs
  );
END;
$$;


ALTER FUNCTION "public"."get_my_keyring_state"() OWNER TO "postgres";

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
-- Name: get_push_blockers("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_push_blockers"("p_actor_id" "uuid") RETURNS "uuid"[]
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT COALESCE(array_agg(b.blocker_id ORDER BY b.blocker_id), ARRAY[]::uuid[])
  FROM public.user_blocks b WHERE b.blocked_id = p_actor_id
$$;


ALTER FUNCTION "public"."get_push_blockers"("p_actor_id" "uuid") OWNER TO "postgres";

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
-- Name: get_vendor_charges(timestamp with time zone, "uuid", integer, smallint); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_vendor_charges"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer, "p_wire_version" smallint) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_charges jsonb;
  v_cursor jsonb;
  v_complete boolean;
BEGIN
  v_actor := public.current_user_id();

  IF p_wire_version IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unsupported_schema';
  END IF;
  IF (p_before_created_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  -- Clear rows are excluded inside the page scan, before the limit, so every
  -- page and cursor counts only sealed charges.
  WITH page AS (
    SELECT vc AS charge,
      row_number() OVER (ORDER BY vc.created_at DESC, vc.id DESC) AS row_no
    FROM public.vendor_charges vc
    WHERE vc.user_id = v_actor
      AND vc.status <> 'cancelled'
      AND vc.ct IS NOT NULL
      AND (
        p_before_id IS NULL
        OR (vc.created_at, vc.id) < (p_before_created_at, p_before_id)
      )
    ORDER BY vc.created_at DESC, vc.id DESC
    LIMIT p_limit + 1
  )
  SELECT
    COALESCE(jsonb_agg(
      public.sealed_vendor_charge_json(p.charge)
      ORDER BY (p.charge).created_at DESC, (p.charge).id DESC
    ) FILTER (WHERE p.row_no <= p_limit), '[]'::jsonb),
    count(*) <= p_limit,
    COALESCE((
      SELECT jsonb_build_object('createdAt', to_jsonb((last_row.charge).created_at), 'id', (last_row.charge).id)
      FROM page last_row
      WHERE last_row.row_no = p_limit AND (SELECT count(*) FROM page) > p_limit
    ), 'null'::jsonb)
  INTO v_charges, v_complete, v_cursor
  FROM page p;

  RETURN jsonb_build_object(
    'charges', v_charges,
    'nextCursor', v_cursor,
    'complete', v_complete,
    -- Counts stay structural over the same sealed, uncancelled set as the
    -- pages; money sums are computed by the client from the opened pages.
    'total', (
      SELECT count(*)::integer FROM public.vendor_charges
      WHERE user_id = v_actor AND status <> 'cancelled' AND ct IS NOT NULL
    ),
    'receivedCount', (
      SELECT count(*)::integer FROM public.vendor_charges
      WHERE user_id = v_actor AND status = 'received' AND ct IS NOT NULL
    )
  );
END;
$$;


ALTER FUNCTION "public"."get_vendor_charges"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer, "p_wire_version" smallint) OWNER TO "postgres";

--
-- Name: get_vendor_charges_today(timestamp with time zone, timestamp with time zone, timestamp with time zone, "uuid", integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."get_vendor_charges_today"("p_confirmed_from" timestamp with time zone, "p_confirmed_until" timestamp with time zone, "p_before_confirmed_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_charges jsonb;
  v_cursor jsonb;
  v_complete boolean;
BEGIN
  v_actor := public.current_user_id();

  IF (p_before_confirmed_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  -- The client computes its America/Sao_Paulo calendar-day bounds; a local
  -- day spans 23, 24 or 25 hours across DST changes and is half-open.
  IF p_confirmed_from IS NULL OR p_confirmed_until IS NULL
     OR (p_confirmed_until - p_confirmed_from)
        NOT BETWEEN interval '23 hours' AND interval '25 hours' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  WITH page AS (
    SELECT vc AS charge,
      row_number() OVER (ORDER BY vc.confirmed_at DESC, vc.id DESC) AS row_no
    FROM public.vendor_charges vc
    WHERE vc.user_id = v_actor
      AND vc.status = 'received'
      AND vc.ct IS NOT NULL
      AND vc.confirmed_at >= p_confirmed_from
      AND vc.confirmed_at < p_confirmed_until
      AND (
        p_before_id IS NULL
        OR (vc.confirmed_at, vc.id) < (p_before_confirmed_at, p_before_id)
      )
    ORDER BY vc.confirmed_at DESC, vc.id DESC
    LIMIT p_limit + 1
  )
  SELECT
    COALESCE(jsonb_agg(
      public.sealed_vendor_charge_json(p.charge)
      ORDER BY (p.charge).confirmed_at DESC, (p.charge).id DESC
    ) FILTER (WHERE p.row_no <= p_limit), '[]'::jsonb),
    count(*) <= p_limit,
    COALESCE((
      SELECT jsonb_build_object('confirmedAt', to_jsonb((last_row.charge).confirmed_at), 'id', (last_row.charge).id)
      FROM page last_row
      WHERE last_row.row_no = p_limit AND (SELECT count(*) FROM page) > p_limit
    ), 'null'::jsonb)
  INTO v_charges, v_complete, v_cursor
  FROM page p;

  RETURN jsonb_build_object(
    'charges', v_charges,
    'nextCursor', v_cursor,
    'complete', v_complete
  );
END;
$$;


ALTER FUNCTION "public"."get_vendor_charges_today"("p_confirmed_from" timestamp with time zone, "p_confirmed_until" timestamp with time zone, "p_before_confirmed_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) OWNER TO "postgres";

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
-- Name: increment_rate_limit("text", "text", integer, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."increment_rate_limit"("p_bucket" "text", "p_subject" "text", "p_limit" integer, "p_window_seconds" integer) RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
  v_now   timestamptz := now();
  v_count integer;
BEGIN
  -- Validate before any cleanup or counter mutation. SQL is the trust
  -- boundary: the TypeScript wrapper performs the same checks first, but
  -- this function must not trust any caller.
  IF p_bucket IS NULL OR btrim(p_bucket) = '' OR octet_length(p_bucket) > 64
     OR p_subject IS NULL OR btrim(p_subject) = '' OR octet_length(p_subject) > 512
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 1000
     OR p_window_seconds IS NULL OR p_window_seconds < 1 OR p_window_seconds > 86400
  THEN
    RAISE EXCEPTION 'invalid_rate_limit_arguments' USING ERRCODE = '22023';
  END IF;

  -- Probabilistic cleanup: ~0.1% of calls purge stale rows (> 24 hours old).
  -- Runs only after argument validation, through the trusted function owner.
  IF random() < 0.001 THEN
    DELETE FROM public.rate_limit_counters
     WHERE window_start < v_now - INTERVAL '24 hours';
  END IF;

  -- One atomic UPSERT: no preliminary SELECT, so there is no absent-row gap
  -- for a second cold-start transaction to race into. The primary key
  -- constraint itself serializes concurrent inserts for the same key.
  INSERT INTO public.rate_limit_counters AS counters (bucket, subject, window_start, count)
  VALUES (p_bucket, p_subject, v_now, 1)
  ON CONFLICT (bucket, subject) DO UPDATE
    SET window_start =
          CASE
            WHEN counters.window_start <= v_now - (p_window_seconds * interval '1 second')
              THEN v_now
            ELSE counters.window_start
          END,
        count =
          CASE
            WHEN counters.window_start <= v_now - (p_window_seconds * interval '1 second')
              THEN 1
            WHEN counters.count < 1 OR counters.count >= p_limit
              THEN p_limit + 1
            ELSE counters.count + 1
          END
  RETURNING counters.count INTO v_count;

  RETURN v_count <= p_limit;
END;
$$;


ALTER FUNCTION "public"."increment_rate_limit"("p_bucket" "text", "p_subject" "text", "p_limit" integer, "p_window_seconds" integer) OWNER TO "postgres";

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
-- Name: read_apple_credential_for_revocation("uuid"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."read_apple_credential_for_revocation"("p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT CASE WHEN c.user_id IS NULL THEN NULL ELSE jsonb_build_object(
    'appleSubject', c.apple_subject,
    'refreshTokenEncrypted', c.refresh_token_encrypted
  ) END
  FROM public.apple_sign_in_credentials c
  WHERE c.user_id = p_user_id;
$$;


ALTER FUNCTION "public"."read_apple_credential_for_revocation"("p_user_id" "uuid") OWNER TO "postgres";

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
-- Name: record_vendor_charge("uuid", integer, "bytea"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."record_vendor_charge"("p_charge_id" "uuid", "p_account_generation" integer, "p_ct" "bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_row public.vendor_charges%ROWTYPE;
BEGIN
  v_actor := public.current_user_id();

  IF p_charge_id IS NULL
     OR p_account_generation IS NULL OR p_account_generation < 1
     OR p_ct IS NULL OR octet_length(p_ct) NOT BETWEEN 29 AND 1024 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  -- An exact retry of the same id/account/generation/ct replays the stored
  -- row before any rate-limit budget is consumed.
  SELECT * INTO v_row
  FROM public.vendor_charges
  WHERE id = p_charge_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_row.user_id <> v_actor
       OR v_row.account_generation IS DISTINCT FROM p_account_generation
       OR v_row.ct IS DISTINCT FROM p_ct THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_row.status = 'cancelled' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'charge_cancelled';
    END IF;
    RETURN public.sealed_vendor_charge_json(v_row);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_account_generation
      AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  IF NOT public.increment_rate_limit('vendor_charges', v_actor::text, 60, 3600) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'charge_rate_limited';
  END IF;

  INSERT INTO public.vendor_charges (id, user_id, ct, account_generation, status)
  VALUES (p_charge_id, v_actor, p_ct, p_account_generation, 'pending')
  ON CONFLICT (id) DO NOTHING
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    -- A concurrent retry of the same id won the insert race; it must carry
    -- the exact same tuple to be treated as a replay.
    SELECT * INTO v_row FROM public.vendor_charges WHERE id = p_charge_id;
    IF v_row.user_id <> v_actor
       OR v_row.account_generation IS DISTINCT FROM p_account_generation
       OR v_row.ct IS DISTINCT FROM p_ct THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  END IF;
  IF v_row.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'charge_cancelled';
  END IF;

  RETURN public.sealed_vendor_charge_json(v_row);
END;
$$;


ALTER FUNCTION "public"."record_vendor_charge"("p_charge_id" "uuid", "p_account_generation" integer, "p_ct" "bytea") OWNER TO "postgres";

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
-- Name: rotate_group_epoch("uuid", integer, "jsonb", "bytea", "bytea", integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."rotate_group_epoch"("p_group_id" "uuid", "p_expected_epoch" integer, "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_current_epoch integer;
  v_rotation_required_at timestamptz;
  v_new_epoch integer;
  v_wrapped_count integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_expected_epoch IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_live_device_session(v_actor);
  PERFORM public.assert_member(p_group_id, v_actor);

  PERFORM public.assert_dm_open(p_group_id);

  SELECT current_epoch, rotation_required_at INTO v_current_epoch, v_rotation_required_at FROM public.groups WHERE id = p_group_id;
  IF v_current_epoch IS NULL OR v_current_epoch <> p_expected_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;

  IF v_current_epoch >= 1000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_limit';
  END IF;

  IF v_rotation_required_at IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  PERFORM public.assert_epoch_proof_creator(
    v_actor, p_commitment, p_signature, p_creator_generation
  );

  IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' OR jsonb_array_length(p_wraps) < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_new_epoch := v_current_epoch + 1;
  v_wrapped_count := public.assert_keyring_wraps_complete(p_group_id, v_new_epoch, p_wraps);

  INSERT INTO public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
  VALUES (p_group_id, v_new_epoch, v_actor, p_commitment, p_signature, p_creator_generation);

  UPDATE public.groups
  SET current_epoch = v_new_epoch, rotation_required_at = NULL
  WHERE id = p_group_id;

  IF public.store_keyring_wraps(p_group_id, v_actor, p_wraps) <> v_wrapped_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
  END IF;

  UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND (is_active OR sealed_keyring IS NOT NULL);

  PERFORM realtime.send(
    jsonb_build_object('group_id', p_group_id),
    'keyring',
    'group:' || p_group_id::text,
    true
  );

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', p_group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id AND gm.status = 'invited';

  RETURN jsonb_build_object('epoch', v_new_epoch);
END;
$$;


ALTER FUNCTION "public"."rotate_group_epoch"("p_group_id" "uuid", "p_expected_epoch" integer, "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) OWNER TO "postgres";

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
-- Name: vendor_charges; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."vendor_charges" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "confirmed_at" timestamp with time zone,
    "ct" "bytea",
    "account_generation" integer,
    CONSTRAINT "vendor_charges_sealed_tuple_valid" CHECK ((("ct" IS NOT NULL) AND ("account_generation" IS NOT NULL) AND ("account_generation" >= 1) AND (("octet_length"("ct") >= 29) AND ("octet_length"("ct") <= 1024)))),
    CONSTRAINT "vendor_charges_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'received'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."vendor_charges" OWNER TO "postgres";

--
-- Name: sealed_vendor_charge_json("public"."vendor_charges"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."sealed_vendor_charge_json"("p_charge" "public"."vendor_charges") RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object(
    'id', p_charge.id,
    'userId', p_charge.user_id,
    'generation', p_charge.account_generation,
    'ct', to_jsonb(p_charge.ct),
    'status', p_charge.status,
    'createdAt', to_jsonb(p_charge.created_at),
    'confirmedAt', to_jsonb(p_charge.confirmed_at)
  );
$$;


ALTER FUNCTION "public"."sealed_vendor_charge_json"("p_charge" "public"."vendor_charges") OWNER TO "postgres";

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
-- Name: store_apple_credential("uuid", "text", "text"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."store_apple_credential"("p_user_id" "uuid", "p_apple_subject" "text", "p_refresh_token_encrypted" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_deleted_at timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_apple_subject IS NULL OR p_refresh_token_encrypted IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  SELECT deleted_at INTO v_deleted_at FROM public.users WHERE id = p_user_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  IF v_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'account_deleted';
  END IF;
  INSERT INTO public.apple_sign_in_credentials (user_id, apple_subject, refresh_token_encrypted)
  VALUES (p_user_id, p_apple_subject, p_refresh_token_encrypted)
  ON CONFLICT (user_id) DO UPDATE
  SET apple_subject = EXCLUDED.apple_subject,
      refresh_token_encrypted = EXCLUDED.refresh_token_encrypted,
      updated_at = now();
END;
$$;


ALTER FUNCTION "public"."store_apple_credential"("p_user_id" "uuid", "p_apple_subject" "text", "p_refresh_token_encrypted" "text") OWNER TO "postgres";

--
-- Name: store_keyring_wraps("uuid", "uuid", "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."store_keyring_wraps"("p_group_id" "uuid", "p_actor" "uuid", "p_wraps" "jsonb") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $_$
DECLARE
  v_wrap jsonb;
  v_epoch integer;
  v_recipient uuid;
  v_generation integer;
  v_sealed_text text;
  v_sealed bytea;
  v_inserted integer := 0;
  v_row_count integer;
BEGIN
  IF p_group_id IS NULL OR p_actor IS NULL
     OR jsonb_typeof(p_wraps) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_wraps) > 1000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  FOR v_wrap IN SELECT * FROM jsonb_array_elements(p_wraps) LOOP
    BEGIN
      IF v_wrap IS NULL OR jsonb_typeof(v_wrap) <> 'object' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      v_epoch := v_wrap->>'epoch';
      v_recipient := v_wrap->>'recipientId';
      v_generation := v_wrap->>'recipientGeneration';
      v_sealed_text := v_wrap->>'sealed';

      IF v_epoch IS NULL OR v_epoch < 1
         OR v_recipient IS NULL
         OR v_generation IS NULL OR v_generation < 1
         OR v_sealed_text IS NULL OR v_sealed_text !~* '^\\x([0-9a-f]{2})+$' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;

      v_sealed := decode(substr(v_sealed_text, 3), 'hex');
    EXCEPTION
      WHEN data_exception THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END;

    IF octet_length(v_sealed) < 1 OR octet_length(v_sealed) > 256 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.group_epochs ge
      WHERE ge.group_id = p_group_id AND ge.epoch = v_epoch
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    -- Only the active generation takes a new epoch key: a superseded one can
    -- belong to a device that was revoked.
    IF NOT EXISTS (
      SELECT 1 FROM public.account_keys ak
      WHERE ak.user_id = v_recipient
        AND ak.generation = v_generation
        AND ak.superseded_at IS NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
    END IF;

    INSERT INTO public.keyring_wraps (group_id, epoch, recipient_id, recipient_generation, sealed, created_by)
    VALUES (p_group_id, v_epoch, v_recipient, v_generation, v_sealed, p_actor)
    ON CONFLICT (group_id, epoch, recipient_id, recipient_generation) DO NOTHING;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    v_inserted := v_inserted + v_row_count;
  END LOOP;

  RETURN v_inserted;
END;
$_$;


ALTER FUNCTION "public"."store_keyring_wraps"("p_group_id" "uuid", "p_actor" "uuid", "p_wraps" "jsonb") OWNER TO "postgres";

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
-- Name: upload_self_wraps("uuid", "jsonb"); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION "public"."upload_self_wraps"("p_group_id" "uuid", "p_wraps" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_generation integer;
  v_current_epoch integer;
  v_invalid integer;
  v_stale integer;
  v_row_count integer;
  v_distinct_epochs integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  SELECT ak.generation INTO v_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  SELECT current_epoch INTO v_current_epoch
  FROM public.groups WHERE id = p_group_id;

  IF jsonb_typeof(p_wraps) IS DISTINCT FROM 'array' OR jsonb_array_length(p_wraps) < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  BEGIN
    SELECT count(*) FILTER (WHERE NOT (
             w."recipientId" = v_actor
             AND w."recipientGeneration" = v_generation
             AND EXISTS (
               SELECT 1 FROM public.group_epochs ge
               WHERE ge.group_id = p_group_id AND ge.epoch = w.epoch
             )
           )),
           count(*) FILTER (WHERE w."recipientId" = v_actor
             AND w."recipientGeneration" >= 1
             AND w."recipientGeneration" <> v_generation),
           count(*),
           count(DISTINCT w.epoch)
    INTO v_invalid, v_stale, v_row_count, v_distinct_epochs
    FROM jsonb_to_recordset(p_wraps) AS w(epoch integer, "recipientId" uuid, "recipientGeneration" integer);
  EXCEPTION
    WHEN data_exception THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END;

  IF v_stale > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  IF v_current_epoch IS NULL OR v_invalid > 0 OR v_distinct_epochs > v_current_epoch
     OR v_row_count <> v_distinct_epochs THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.store_keyring_wraps(p_group_id, v_actor, p_wraps);
END;
$$;


ALTER FUNCTION "public"."upload_self_wraps"("p_group_id" "uuid", "p_wraps" "jsonb") OWNER TO "postgres";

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
-- Name: apple_sign_in_credentials; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."apple_sign_in_credentials" (
    "user_id" "uuid" NOT NULL,
    "apple_subject" "text" NOT NULL,
    "refresh_token_encrypted" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "apple_sign_in_credentials_subject_bounds" CHECK ((("btrim"("apple_subject") <> ''::"text") AND (("octet_length"("apple_subject") >= 1) AND ("octet_length"("apple_subject") <= 255)))),
    CONSTRAINT "apple_sign_in_credentials_token_v1" CHECK ((("octet_length"("refresh_token_encrypted") <= 2048) AND (("refresh_token_encrypted" COLLATE "C") ~ '^v1[.][a-z0-9_-]{1,16}[.][A-Za-z0-9_-]{16}[.]([A-Za-z0-9_-]{21}[AQgw]|[A-Za-z0-9_-]{22}[AEIMQUYcgkosw048]|[A-Za-z0-9_-]{24}([A-Za-z0-9_-]{4})*([A-Za-z0-9_-][AQgw]|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048])?)$'::"text")))
);


ALTER TABLE "public"."apple_sign_in_credentials" OWNER TO "postgres";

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
-- Name: group_id_reservations; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."group_id_reservations" (
    "group_id" "uuid" NOT NULL,
    "reserved_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."group_id_reservations" OWNER TO "postgres";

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
-- Name: group_member_departures; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."group_member_departures" (
    "group_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "departed_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."group_member_departures" OWNER TO "postgres";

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
-- Name: keyring_discards; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."keyring_discards" (
    "group_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "generation" integer NOT NULL,
    "fulfilled_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."keyring_discards" OWNER TO "postgres";

--
-- Name: keyring_wraps; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."keyring_wraps" (
    "group_id" "uuid" NOT NULL,
    "epoch" integer NOT NULL,
    "recipient_id" "uuid" NOT NULL,
    "recipient_generation" integer NOT NULL,
    "sealed" "bytea" NOT NULL,
    "created_by" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "keyring_wraps_sealed_check" CHECK ((("octet_length"("sealed") >= 1) AND ("octet_length"("sealed") <= 256)))
);


ALTER TABLE "public"."keyring_wraps" OWNER TO "postgres";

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
-- Name: push_subscriptions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."push_subscriptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "channel" "text" NOT NULL,
    "endpoint_digest" "bytea" NOT NULL,
    "subscription_encrypted" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "push_subscriptions_channel_check" CHECK (("channel" = ANY (ARRAY['web'::"text", 'fcm'::"text"]))),
    CONSTRAINT "push_subscriptions_endpoint_digest_length" CHECK (("octet_length"("endpoint_digest") = 32)),
    CONSTRAINT "push_subscriptions_secret_v1" CHECK ((("octet_length"("subscription_encrypted") <= 16384) AND (("subscription_encrypted" COLLATE "C") ~ '^v1[.][a-z0-9_-]{1,16}[.][A-Za-z0-9_-]{16}[.]([A-Za-z0-9_-]{21}[AQgw]|[A-Za-z0-9_-]{22}[AEIMQUYcgkosw048]|[A-Za-z0-9_-]{24}([A-Za-z0-9_-]{4})*([A-Za-z0-9_-][AQgw]|[A-Za-z0-9_-]{2}[AEIMQUYcgkosw048])?)$'::"text")))
);


ALTER TABLE "public"."push_subscriptions" OWNER TO "postgres";

--
-- Name: rate_limit_counters; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE "public"."rate_limit_counters" (
    "bucket" "text" NOT NULL,
    "subject" "text" NOT NULL,
    "window_start" timestamp with time zone NOT NULL,
    "count" integer NOT NULL,
    CONSTRAINT "rate_limit_counters_bucket_bounds" CHECK ((("btrim"("bucket") <> ''::"text") AND (("octet_length"("bucket") >= 1) AND ("octet_length"("bucket") <= 64)))),
    CONSTRAINT "rate_limit_counters_count_bounds" CHECK ((("count" >= 1) AND ("count" <= 1001))),
    CONSTRAINT "rate_limit_counters_subject_bounds" CHECK ((("btrim"("subject") <> ''::"text") AND (("octet_length"("subject") >= 1) AND ("octet_length"("subject") <= 512))))
);


ALTER TABLE "public"."rate_limit_counters" OWNER TO "postgres";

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
-- Name: account_devices account_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."account_devices"
    ADD CONSTRAINT "account_devices_pkey" PRIMARY KEY ("id");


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
-- Name: account_keys account_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."account_keys"
    ADD CONSTRAINT "account_keys_pkey" PRIMARY KEY ("user_id", "generation");


--
-- Name: apple_sign_in_credentials apple_sign_in_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."apple_sign_in_credentials"
    ADD CONSTRAINT "apple_sign_in_credentials_pkey" PRIMARY KEY ("user_id");


--
-- Name: assignment_room_claims assignment_room_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."assignment_room_claims"
    ADD CONSTRAINT "assignment_room_claims_pkey" PRIMARY KEY ("room_id", "item_id", "participant_id");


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
-- Name: conversation_reads conversation_reads_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."conversation_reads"
    ADD CONSTRAINT "conversation_reads_pkey" PRIMARY KEY ("user_id", "group_id");


--
-- Name: device_approval_requests device_approval_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."device_approval_requests"
    ADD CONSTRAINT "device_approval_requests_pkey" PRIMARY KEY ("id");


--
-- Name: dm_opt_outs dm_opt_outs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."dm_opt_outs"
    ADD CONSTRAINT "dm_opt_outs_pkey" PRIMARY KEY ("user_id", "other_user_id");


--
-- Name: group_epochs group_epochs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_epochs"
    ADD CONSTRAINT "group_epochs_pkey" PRIMARY KEY ("group_id", "epoch");


--
-- Name: group_events group_events_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_events"
    ADD CONSTRAINT "group_events_pkey" PRIMARY KEY ("id");


--
-- Name: group_id_reservations group_id_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_id_reservations"
    ADD CONSTRAINT "group_id_reservations_pkey" PRIMARY KEY ("group_id");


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
-- Name: group_member_departures group_member_departures_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_departures"
    ADD CONSTRAINT "group_member_departures_pkey" PRIMARY KEY ("group_id", "user_id");


--
-- Name: group_member_exclusions group_member_exclusions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_exclusions"
    ADD CONSTRAINT "group_member_exclusions_pkey" PRIMARY KEY ("group_id", "user_id");


--
-- Name: group_member_pix group_member_pix_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_member_pix"
    ADD CONSTRAINT "group_member_pix_pkey" PRIMARY KEY ("group_id", "user_id");


--
-- Name: group_members group_members_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."group_members"
    ADD CONSTRAINT "group_members_pkey" PRIMARY KEY ("group_id", "user_id");


--
-- Name: groups groups_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."groups"
    ADD CONSTRAINT "groups_pkey" PRIMARY KEY ("id");


--
-- Name: keyring_discards keyring_discards_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_discards"
    ADD CONSTRAINT "keyring_discards_pkey" PRIMARY KEY ("group_id", "user_id", "generation", "fulfilled_by");


--
-- Name: keyring_wraps keyring_wraps_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_wraps"
    ADD CONSTRAINT "keyring_wraps_pkey" PRIMARY KEY ("group_id", "epoch", "recipient_id", "recipient_generation");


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
-- Name: ledger_membership_facts ledger_membership_facts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."ledger_membership_facts"
    ADD CONSTRAINT "ledger_membership_facts_pkey" PRIMARY KEY ("group_id", "seq");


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
-- Name: push_subscriptions push_subscriptions_endpoint_digest_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_endpoint_digest_key" UNIQUE ("endpoint_digest");


--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id");


--
-- Name: rate_limit_counters rate_limit_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."rate_limit_counters"
    ADD CONSTRAINT "rate_limit_counters_pkey" PRIMARY KEY ("bucket", "subject");


--
-- Name: reports reports_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."reports"
    ADD CONSTRAINT "reports_pkey" PRIMARY KEY ("id");


--
-- Name: user_blocks user_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."user_blocks"
    ADD CONSTRAINT "user_blocks_pkey" PRIMARY KEY ("blocker_id", "blocked_id");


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
-- Name: vendor_charges vendor_charges_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."vendor_charges"
    ADD CONSTRAINT "vendor_charges_pkey" PRIMARY KEY ("id");


--
-- Name: assignment_room_members_expiry_idx; Type: INDEX; Schema: guest_credentials; Owner: postgres
--

CREATE INDEX "assignment_room_members_expiry_idx" ON "guest_credentials"."assignment_room_members" USING "btree" ("expires_at") WHERE ("revoked_at" IS NULL);


--
-- Name: account_devices_one_per_session; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "account_devices_one_per_session" ON "public"."account_devices" USING "btree" ("user_id", "session_id") WHERE ("session_id" IS NOT NULL);


--
-- Name: account_keys_one_active; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "account_keys_one_active" ON "public"."account_keys" USING "btree" ("user_id") WHERE ("superseded_at" IS NULL);


--
-- Name: assignment_room_claims_participant_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "assignment_room_claims_participant_idx" ON "public"."assignment_room_claims" USING "btree" ("room_id", "participant_id");


--
-- Name: assignment_room_participants_active_user_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "assignment_room_participants_active_user_idx" ON "public"."assignment_room_participants" USING "btree" ("room_id", "user_id") WHERE (("user_id" IS NOT NULL) AND ("removed_at" IS NULL));


--
-- Name: assignment_room_participants_user_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "assignment_room_participants_user_idx" ON "public"."assignment_room_participants" USING "btree" ("user_id") WHERE (("user_id" IS NOT NULL) AND ("removed_at" IS NULL));


--
-- Name: assignment_rooms_host_created_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "assignment_rooms_host_created_idx" ON "public"."assignment_rooms" USING "btree" ("host_user_id", "created_at" DESC, "id" DESC);


--
-- Name: assignment_rooms_open_group_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "assignment_rooms_open_group_idx" ON "public"."assignment_rooms" USING "btree" (((("group_target" ->> 'groupId'::"text"))::"uuid"), "created_at" DESC, "id" DESC) WHERE (("status" = 'open'::"text") AND (("group_target" ->> 'kind'::"text") = 'existing'::"text"));


--
-- Name: chat_messages_group_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "chat_messages_group_idx" ON "public"."chat_messages" USING "btree" ("group_id", "created_at" DESC, "id" DESC);


--
-- Name: chat_messages_group_sender_sealed_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "chat_messages_group_sender_sealed_idx" ON "public"."chat_messages" USING "btree" ("group_id", "sender_id") WHERE ("ct" IS NOT NULL);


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
-- Name: group_invite_links_one_active; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "group_invite_links_one_active" ON "public"."group_invite_links" USING "btree" ("group_id") WHERE "is_active";


--
-- Name: group_members_user_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "group_members_user_idx" ON "public"."group_members" USING "btree" ("user_id") WHERE ("status" = 'accepted'::"public"."member_status");


--
-- Name: groups_active_dm_pair_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX "groups_active_dm_pair_idx" ON "public"."groups" USING "btree" ("dm_user_a", "dm_user_b") WHERE (("kind" = 'dm'::"public"."group_kind") AND ("dm_closed_at" IS NULL));


--
-- Name: ledger_expense_versions_group_author_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_expense_versions_group_author_idx" ON "public"."ledger_expense_versions" USING "btree" ("group_id", "author_id");


--
-- Name: ledger_expense_versions_participants_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_expense_versions_participants_idx" ON "public"."ledger_expense_versions" USING "gin" ("participant_user_ids");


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
-- Name: ledger_guests_created_in_expense_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_guests_created_in_expense_idx" ON "public"."ledger_guests" USING "btree" ("created_in_expense_id");


--
-- Name: ledger_guests_group_claimed_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_guests_group_claimed_idx" ON "public"."ledger_guests" USING "btree" ("group_id", "claimed_seq") WHERE ("claimed_by" IS NOT NULL);


--
-- Name: ledger_settlements_group_author_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_settlements_group_author_idx" ON "public"."ledger_settlements" USING "btree" ("group_id", "author_id");


--
-- Name: ledger_settlements_group_void_author_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "ledger_settlements_group_void_author_idx" ON "public"."ledger_settlements" USING "btree" ("group_id", "void_author_id") WHERE ("void_author_id" IS NOT NULL);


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
-- Name: user_blocks_blocked_id_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "user_blocks_blocked_id_idx" ON "public"."user_blocks" USING "btree" ("blocked_id", "blocker_id");


--
-- Name: vendor_charges_user_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "vendor_charges_user_idx" ON "public"."vendor_charges" USING "btree" ("user_id", "created_at" DESC);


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


--
-- Name: users set_users_updated_at; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER "set_users_updated_at" BEFORE UPDATE ON "public"."users" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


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
-- Name: apple_sign_in_credentials apple_sign_in_credentials_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."apple_sign_in_credentials"
    ADD CONSTRAINT "apple_sign_in_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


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
-- Name: device_approval_requests device_approval_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."device_approval_requests"
    ADD CONSTRAINT "device_approval_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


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
-- Name: keyring_discards keyring_discards_fulfilled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_discards"
    ADD CONSTRAINT "keyring_discards_fulfilled_by_fkey" FOREIGN KEY ("fulfilled_by") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: keyring_discards keyring_discards_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_discards"
    ADD CONSTRAINT "keyring_discards_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: keyring_discards keyring_discards_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_discards"
    ADD CONSTRAINT "keyring_discards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: keyring_wraps keyring_wraps_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_wraps"
    ADD CONSTRAINT "keyring_wraps_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id");


--
-- Name: keyring_wraps keyring_wraps_group_id_epoch_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_wraps"
    ADD CONSTRAINT "keyring_wraps_group_id_epoch_fkey" FOREIGN KEY ("group_id", "epoch") REFERENCES "public"."group_epochs"("group_id", "epoch") ON DELETE CASCADE;


--
-- Name: keyring_wraps keyring_wraps_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_wraps"
    ADD CONSTRAINT "keyring_wraps_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE CASCADE;


--
-- Name: keyring_wraps keyring_wraps_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_wraps"
    ADD CONSTRAINT "keyring_wraps_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: keyring_wraps keyring_wraps_recipient_id_recipient_generation_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_wraps"
    ADD CONSTRAINT "keyring_wraps_recipient_id_recipient_generation_fkey" FOREIGN KEY ("recipient_id", "recipient_generation") REFERENCES "public"."account_keys"("user_id", "generation") ON DELETE CASCADE;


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
-- Name: push_subscriptions push_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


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
-- Name: vendor_charges vendor_charges_account_generation_fk; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."vendor_charges"
    ADD CONSTRAINT "vendor_charges_account_generation_fk" FOREIGN KEY ("user_id", "account_generation") REFERENCES "public"."account_keys"("user_id", "generation") ON DELETE CASCADE;


--
-- Name: vendor_charges vendor_charges_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."vendor_charges"
    ADD CONSTRAINT "vendor_charges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: assignment_room_access; Type: ROW SECURITY; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE "guest_credentials"."assignment_room_access" ENABLE ROW LEVEL SECURITY;

--
-- Name: assignment_room_members; Type: ROW SECURITY; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE "guest_credentials"."assignment_room_members" ENABLE ROW LEVEL SECURITY;

--
-- Name: ledger_claim_tokens; Type: ROW SECURITY; Schema: guest_credentials; Owner: postgres
--

ALTER TABLE "guest_credentials"."ledger_claim_tokens" ENABLE ROW LEVEL SECURITY;

--
-- Name: account_devices; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."account_devices" ENABLE ROW LEVEL SECURITY;

--
-- Name: account_key_backups; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."account_key_backups" ENABLE ROW LEVEL SECURITY;

--
-- Name: account_keys; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."account_keys" ENABLE ROW LEVEL SECURITY;

--
-- Name: apple_sign_in_credentials; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."apple_sign_in_credentials" ENABLE ROW LEVEL SECURITY;

--
-- Name: assignment_room_claims; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."assignment_room_claims" ENABLE ROW LEVEL SECURITY;

--
-- Name: assignment_room_items; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."assignment_room_items" ENABLE ROW LEVEL SECURITY;

--
-- Name: assignment_room_participants; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."assignment_room_participants" ENABLE ROW LEVEL SECURITY;

--
-- Name: assignment_rooms; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."assignment_rooms" ENABLE ROW LEVEL SECURITY;

--
-- Name: chat_messages; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."chat_messages" ENABLE ROW LEVEL SECURITY;

--
-- Name: conversation_reads; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."conversation_reads" ENABLE ROW LEVEL SECURITY;

--
-- Name: device_approval_requests; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."device_approval_requests" ENABLE ROW LEVEL SECURITY;

--
-- Name: dm_opt_outs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."dm_opt_outs" ENABLE ROW LEVEL SECURITY;

--
-- Name: group_epochs; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_epochs" ENABLE ROW LEVEL SECURITY;

--
-- Name: group_events; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_events" ENABLE ROW LEVEL SECURITY;

--
-- Name: group_id_reservations; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_id_reservations" ENABLE ROW LEVEL SECURITY;

--
-- Name: group_invite_links; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_invite_links" ENABLE ROW LEVEL SECURITY;

--
-- Name: group_member_departures; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_member_departures" ENABLE ROW LEVEL SECURITY;

--
-- Name: group_member_exclusions; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_member_exclusions" ENABLE ROW LEVEL SECURITY;

--
-- Name: group_member_pix; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_member_pix" ENABLE ROW LEVEL SECURITY;

--
-- Name: group_members; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."group_members" ENABLE ROW LEVEL SECURITY;

--
-- Name: groups; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."groups" ENABLE ROW LEVEL SECURITY;

--
-- Name: keyring_discards; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."keyring_discards" ENABLE ROW LEVEL SECURITY;

--
-- Name: keyring_wraps; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."keyring_wraps" ENABLE ROW LEVEL SECURITY;

--
-- Name: ledger_expense_versions; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."ledger_expense_versions" ENABLE ROW LEVEL SECURITY;

--
-- Name: ledger_expenses; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."ledger_expenses" ENABLE ROW LEVEL SECURITY;

--
-- Name: ledger_guests; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."ledger_guests" ENABLE ROW LEVEL SECURITY;

--
-- Name: ledger_membership_facts; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."ledger_membership_facts" ENABLE ROW LEVEL SECURITY;

--
-- Name: ledger_settlements; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."ledger_settlements" ENABLE ROW LEVEL SECURITY;

--
-- Name: push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."push_subscriptions" ENABLE ROW LEVEL SECURITY;

--
-- Name: rate_limit_counters; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."rate_limit_counters" ENABLE ROW LEVEL SECURITY;

--
-- Name: reports; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."reports" ENABLE ROW LEVEL SECURITY;

--
-- Name: user_blocks; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."user_blocks" ENABLE ROW LEVEL SECURITY;

--
-- Name: users; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."users" ENABLE ROW LEVEL SECURITY;

--
-- Name: vendor_charges; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."vendor_charges" ENABLE ROW LEVEL SECURITY;

--
-- Name: SCHEMA "guest_credentials"; Type: ACL; Schema: -; Owner: postgres
--

GRANT USAGE ON SCHEMA "guest_credentials" TO "service_role";


--
-- Name: SCHEMA "public"; Type: ACL; Schema: -; Owner: pg_database_owner
--

GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";


--
-- Name: FUNCTION "ledger_guest_routing"("p_guest_id" "uuid"); Type: ACL; Schema: guest_credentials; Owner: postgres
--

REVOKE ALL ON FUNCTION "guest_credentials"."ledger_guest_routing"("p_guest_id" "uuid") FROM PUBLIC;


--
-- Name: TABLE "ledger_claim_tokens"; Type: ACL; Schema: guest_credentials; Owner: postgres
--

GRANT ALL ON TABLE "guest_credentials"."ledger_claim_tokens" TO "service_role";


--
-- Name: FUNCTION "lock_ledger_claim_token"("p_token" "text"); Type: ACL; Schema: guest_credentials; Owner: postgres
--

REVOKE ALL ON FUNCTION "guest_credentials"."lock_ledger_claim_token"("p_token" "text") FROM PUBLIC;


--
-- Name: FUNCTION "retire_ledger_guest_tokens_on_epoch_change"(); Type: ACL; Schema: guest_credentials; Owner: postgres
--

REVOKE ALL ON FUNCTION "guest_credentials"."retire_ledger_guest_tokens_on_epoch_change"() FROM PUBLIC;


--
-- Name: FUNCTION "accept_invitation"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."accept_invitation"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."accept_invitation"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."accept_invitation"("p_group_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "announce_assignment_room"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."announce_assignment_room"("p_room_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."announce_assignment_room"("p_room_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."announce_assignment_room"("p_room_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "append_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."append_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea") TO "authenticated";


--
-- Name: FUNCTION "append_group_membership_fact"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_group_membership_fact"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_group_membership_fact"() TO "service_role";


--
-- Name: FUNCTION "append_ledger_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea", "p_assignment_room_id" "uuid", "p_room_bill_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_ledger_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea", "p_assignment_room_id" "uuid", "p_room_bill_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_ledger_expense_version"("p_group_id" "uuid", "p_expense_id" "uuid", "p_version_no" integer, "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_lifecycle" "public"."expense_status", "p_participant_user_ids" "uuid"[], "p_money_ct" "bytea", "p_content_ct" "bytea", "p_prev_hash" "bytea", "p_signature" "bytea", "p_version_hash" "bytea", "p_guest_ids" "uuid"[], "p_client_id" "uuid", "p_expected_version_no" integer, "p_receipt_digest" "bytea", "p_assignment_room_id" "uuid", "p_room_bill_ct" "bytea") TO "service_role";


--
-- Name: FUNCTION "append_room_expense_version"("p_room_id" "uuid", "p_version" "jsonb", "p_room_bill_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_room_expense_version"("p_room_id" "uuid", "p_version" "jsonb", "p_room_bill_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_room_expense_version"("p_room_id" "uuid", "p_version" "jsonb", "p_room_bill_ct" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."append_room_expense_version"("p_room_id" "uuid", "p_version" "jsonb", "p_room_bill_ct" "bytea") TO "authenticated";


--
-- Name: FUNCTION "append_settlement"("p_group_id" "uuid", "p_settlement_id" "uuid", "p_operation_id" "uuid", "p_from_kind" "public"."participant_kind", "p_from_id" "uuid", "p_to_user_id" "uuid", "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_money_ct" "bytea", "p_signature" "bytea", "p_allow_overpay" boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_settlement"("p_group_id" "uuid", "p_settlement_id" "uuid", "p_operation_id" "uuid", "p_from_kind" "public"."participant_kind", "p_from_id" "uuid", "p_to_user_id" "uuid", "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_money_ct" "bytea", "p_signature" "bytea", "p_allow_overpay" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_settlement"("p_group_id" "uuid", "p_settlement_id" "uuid", "p_operation_id" "uuid", "p_from_kind" "public"."participant_kind", "p_from_id" "uuid", "p_to_user_id" "uuid", "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_money_ct" "bytea", "p_signature" "bytea", "p_allow_overpay" boolean) TO "service_role";
GRANT ALL ON FUNCTION "public"."append_settlement"("p_group_id" "uuid", "p_settlement_id" "uuid", "p_operation_id" "uuid", "p_from_kind" "public"."participant_kind", "p_from_id" "uuid", "p_to_user_id" "uuid", "p_epoch" integer, "p_author_generation" integer, "p_schema_version" smallint, "p_money_ct" "bytea", "p_signature" "bytea", "p_allow_overpay" boolean) TO "authenticated";


--
-- Name: FUNCTION "append_settlement_void"("p_settlement_id" "uuid", "p_author_generation" integer, "p_signature" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."append_settlement_void"("p_settlement_id" "uuid", "p_author_generation" integer, "p_signature" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."append_settlement_void"("p_settlement_id" "uuid", "p_author_generation" integer, "p_signature" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."append_settlement_void"("p_settlement_id" "uuid", "p_author_generation" integer, "p_signature" "bytea") TO "authenticated";


--
-- Name: FUNCTION "archive_group"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."archive_group"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."archive_group"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."archive_group"("p_group_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "assert_dm_open"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_dm_open"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_dm_open"("p_group_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "assert_dm_pair_allowed"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_dm_pair_allowed"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_dm_pair_allowed"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "assert_epoch_proof_creator"("p_actor" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_epoch_proof_creator"("p_actor" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_epoch_proof_creator"("p_actor" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "service_role";


--
-- Name: FUNCTION "assert_keyring_wraps_complete"("p_group_id" "uuid", "p_epoch" integer, "p_wraps" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_keyring_wraps_complete"("p_group_id" "uuid", "p_epoch" integer, "p_wraps" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_keyring_wraps_complete"("p_group_id" "uuid", "p_epoch" integer, "p_wraps" "jsonb") TO "service_role";


--
-- Name: FUNCTION "assert_live_device_session"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_live_device_session"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_live_device_session"("p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "assert_member"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_member"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_member"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "assert_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "assert_user_contact_allowed"("p_actor" "uuid", "p_other" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_user_contact_allowed"("p_actor" "uuid", "p_other" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_user_contact_allowed"("p_actor" "uuid", "p_other" "uuid") TO "service_role";


--
-- Name: FUNCTION "assignment_room_summary_json"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assignment_room_summary_json"("p_room_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assignment_room_summary_json"("p_room_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "assignment_room_topic_allowed"("p_topic" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assignment_room_topic_allowed"("p_topic" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assignment_room_topic_allowed"("p_topic" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."assignment_room_topic_allowed"("p_topic" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."assignment_room_topic_allowed"("p_topic" "text") TO "authenticated";


--
-- Name: FUNCTION "assignment_room_view"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assignment_room_view"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assignment_room_view"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean) TO "service_role";


--
-- Name: FUNCTION "block_user"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."block_user"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."block_user"("p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."block_user"("p_user_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "bootstrap_ledger"("p_chat_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."bootstrap_ledger"("p_chat_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."bootstrap_ledger"("p_chat_version" smallint) TO "service_role";
GRANT ALL ON FUNCTION "public"."bootstrap_ledger"("p_chat_version" smallint) TO "authenticated";


--
-- Name: FUNCTION "broadcast_assignment_room"("p_room_id" "uuid", "p_event" "text", "p_topic" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."broadcast_assignment_room"("p_room_id" "uuid", "p_event" "text", "p_topic" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."broadcast_assignment_room"("p_room_id" "uuid", "p_event" "text", "p_topic" "text") TO "service_role";


--
-- Name: FUNCTION "broadcast_group"("p_group_id" "uuid", "p_ledger_version" bigint, "p_event_id" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."broadcast_group"("p_group_id" "uuid", "p_ledger_version" bigint, "p_event_id" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."broadcast_group"("p_group_id" "uuid", "p_ledger_version" bigint, "p_event_id" bigint) TO "service_role";


--
-- Name: FUNCTION "broadcast_user"("p_user_id" "uuid", "p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."broadcast_user"("p_user_id" "uuid", "p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."broadcast_user"("p_user_id" "uuid", "p_group_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "broadcast_user_event"("p_user_id" "uuid", "p_event" "text", "p_payload" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."broadcast_user_event"("p_user_id" "uuid", "p_event" "text", "p_payload" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."broadcast_user_event"("p_user_id" "uuid", "p_event" "text", "p_payload" "jsonb") TO "service_role";


--
-- Name: FUNCTION "cancel_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."cancel_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) TO "service_role";
GRANT ALL ON FUNCTION "public"."cancel_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) TO "authenticated";


--
-- Name: FUNCTION "cancel_device_approval"("p_request_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."cancel_device_approval"("p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_device_approval"("p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."cancel_device_approval"("p_request_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "cancel_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."cancel_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) TO "authenticated";


--
-- Name: FUNCTION "claim_ledger_guest_participant"("p_guest_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."claim_ledger_guest_participant"("p_guest_id" "uuid") FROM PUBLIC;


--
-- Name: FUNCTION "claim_push_subscription"("p_user_id" "uuid", "p_channel" "text", "p_endpoint_digest" "bytea", "p_subscription_encrypted" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."claim_push_subscription"("p_user_id" "uuid", "p_channel" "text", "p_endpoint_digest" "bytea", "p_subscription_encrypted" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_push_subscription"("p_user_id" "uuid", "p_channel" "text", "p_endpoint_digest" "bytea", "p_subscription_encrypted" "text") TO "service_role";


--
-- Name: FUNCTION "cleanup_expired_rate_limit_counters"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."cleanup_expired_rate_limit_counters"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cleanup_expired_rate_limit_counters"() TO "service_role";


--
-- Name: FUNCTION "clear_invite_profile_preview"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."clear_invite_profile_preview"() FROM PUBLIC;


--
-- Name: FUNCTION "close_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."close_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."close_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) TO "service_role";
GRANT ALL ON FUNCTION "public"."close_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint) TO "authenticated";


--
-- Name: FUNCTION "complete_onboarding"("p_handle" "text", "p_name" "text", "p_pix_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."complete_onboarding"("p_handle" "text", "p_name" "text", "p_pix_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."complete_onboarding"("p_handle" "text", "p_name" "text", "p_pix_ct" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."complete_onboarding"("p_handle" "text", "p_name" "text", "p_pix_ct" "bytea") TO "authenticated";


--
-- Name: FUNCTION "confirm_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."confirm_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."confirm_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) TO "authenticated";


--
-- Name: FUNCTION "consume_ai_request"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."consume_ai_request"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."consume_ai_request"("p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "consume_device_approval"("p_request_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."consume_device_approval"("p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."consume_device_approval"("p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."consume_device_approval"("p_request_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "create_assignment_room"("p_room_id" "uuid", "p_group_target" "jsonb", "p_header_ct" "bytea", "p_summary_ct" "bytea", "p_items" "jsonb", "p_participants" "jsonb", "p_join_token" "text", "p_room_owner_key_ct" "bytea", "p_group_room_key" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."create_assignment_room"("p_room_id" "uuid", "p_group_target" "jsonb", "p_header_ct" "bytea", "p_summary_ct" "bytea", "p_items" "jsonb", "p_participants" "jsonb", "p_join_token" "text", "p_room_owner_key_ct" "bytea", "p_group_room_key" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_assignment_room"("p_room_id" "uuid", "p_group_target" "jsonb", "p_header_ct" "bytea", "p_summary_ct" "bytea", "p_items" "jsonb", "p_participants" "jsonb", "p_join_token" "text", "p_room_owner_key_ct" "bytea", "p_group_room_key" "jsonb") TO "authenticated";


--
-- Name: FUNCTION "create_device_approval_request"("p_device_label" "text", "p_commitment" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."create_device_approval_request"("p_device_label" "text", "p_commitment" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_device_approval_request"("p_device_label" "text", "p_commitment" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."create_device_approval_request"("p_device_label" "text", "p_commitment" "bytea") TO "authenticated";


--
-- Name: FUNCTION "create_group"("p_group_id" "uuid", "p_profile_ct" "bytea", "p_member_ids" "uuid"[], "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."create_group"("p_group_id" "uuid", "p_profile_ct" "bytea", "p_member_ids" "uuid"[], "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_group"("p_group_id" "uuid", "p_profile_ct" "bytea", "p_member_ids" "uuid"[], "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."create_group"("p_group_id" "uuid", "p_profile_ct" "bytea", "p_member_ids" "uuid"[], "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "authenticated";


--
-- Name: FUNCTION "create_invite_link"("p_group_id" "uuid", "p_sealed_keyring" "bytea", "p_profile_preview_ct" "bytea", "p_profile_epoch" integer, "p_profile_revision" integer, "p_expires_at" timestamp with time zone, "p_max_uses" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."create_invite_link"("p_group_id" "uuid", "p_sealed_keyring" "bytea", "p_profile_preview_ct" "bytea", "p_profile_epoch" integer, "p_profile_revision" integer, "p_expires_at" timestamp with time zone, "p_max_uses" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_invite_link"("p_group_id" "uuid", "p_sealed_keyring" "bytea", "p_profile_preview_ct" "bytea", "p_profile_epoch" integer, "p_profile_revision" integer, "p_expires_at" timestamp with time zone, "p_max_uses" integer) TO "authenticated";


--
-- Name: FUNCTION "current_user_id"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."current_user_id"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_id"() TO "service_role";


--
-- Name: FUNCTION "current_user_is_active"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."current_user_is_active"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_is_active"() TO "service_role";
GRANT ALL ON FUNCTION "public"."current_user_is_active"() TO "authenticated";


--
-- Name: FUNCTION "current_user_is_member"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."current_user_is_member"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."current_user_is_member"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."current_user_is_member"("p_group_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "deactivate_invite_link"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."deactivate_invite_link"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."deactivate_invite_link"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."deactivate_invite_link"("p_group_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "decline_device_approval"("p_request_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."decline_device_approval"("p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."decline_device_approval"("p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."decline_device_approval"("p_request_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "decline_invitation"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."decline_invitation"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."decline_invitation"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."decline_invitation"("p_group_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "delete_account"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."delete_account"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_account"("p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "delete_account_key_backup"("p_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."delete_account_key_backup"("p_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_account_key_backup"("p_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."delete_account_key_backup"("p_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "delete_apple_credential"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."delete_apple_credential"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_apple_credential"("p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "delete_group"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."delete_group"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_group"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."delete_group"("p_group_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "discard_my_wraps"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."discard_my_wraps"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."discard_my_wraps"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."discard_my_wraps"("p_group_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "emit_ledger_event"("p_group_id" "uuid", "p_kind" "public"."event_kind", "p_actor" "uuid", "p_subject_user_id" "uuid", "p_payload" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."emit_ledger_event"("p_group_id" "uuid", "p_kind" "public"."event_kind", "p_actor" "uuid", "p_subject_user_id" "uuid", "p_payload" "jsonb") FROM PUBLIC;


--
-- Name: FUNCTION "enforce_assignment_room_immutability"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."enforce_assignment_room_immutability"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enforce_assignment_room_immutability"() TO "service_role";


--
-- Name: FUNCTION "enter_group_assignment_room"("p_room_id" "uuid", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."enter_group_assignment_room"("p_room_id" "uuid", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enter_group_assignment_room"("p_room_id" "uuid", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") TO "authenticated";


--
-- Name: FUNCTION "erase_chat_message"("p_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."erase_chat_message"("p_message_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."erase_chat_message"("p_message_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "erase_chat_message_content"("p_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."erase_chat_message_content"("p_message_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."erase_chat_message_content"("p_message_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "erase_room_participant_identity"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."erase_room_participant_identity"("p_user_id" "uuid") FROM PUBLIC;


--
-- Name: FUNCTION "finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."finalize_assignment_room"("p_room_id" "uuid", "p_expected_revision" bigint, "p_ledger" "jsonb", "p_group_keyring" "jsonb", "p_invitee_wraps" "jsonb", "p_guest_keyring" "jsonb", "p_bindings" "jsonb", "p_new_group_profile_ct" "bytea", "p_new_group_room_key" "jsonb") TO "authenticated";


--
-- Name: FUNCTION "flag_group_keyring_rotation"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."flag_group_keyring_rotation"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."flag_group_keyring_rotation"("p_group_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "fulfill_device_approval"("p_request_id" "uuid", "p_sealed_bundle" "bytea", "p_account_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."fulfill_device_approval"("p_request_id" "uuid", "p_sealed_bundle" "bytea", "p_account_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."fulfill_device_approval"("p_request_id" "uuid", "p_sealed_bundle" "bytea", "p_account_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."fulfill_device_approval"("p_request_id" "uuid", "p_sealed_bundle" "bytea", "p_account_generation" integer) TO "authenticated";


--
-- Name: FUNCTION "fulfill_reshare"("p_group_id" "uuid", "p_user_id" "uuid", "p_generation" integer, "p_wraps" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."fulfill_reshare"("p_group_id" "uuid", "p_user_id" "uuid", "p_generation" integer, "p_wraps" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."fulfill_reshare"("p_group_id" "uuid", "p_user_id" "uuid", "p_generation" integer, "p_wraps" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."fulfill_reshare"("p_group_id" "uuid", "p_user_id" "uuid", "p_generation" integer, "p_wraps" "jsonb") TO "authenticated";


--
-- Name: FUNCTION "get_account_keys"("p_user_ids" "uuid"[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_account_keys"("p_user_ids" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_account_keys"("p_user_ids" "uuid"[]) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_account_keys"("p_user_ids" "uuid"[]) TO "authenticated";


--
-- Name: FUNCTION "get_assignment_room"("p_room_id" "uuid", "p_member_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_assignment_room"("p_room_id" "uuid", "p_member_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_assignment_room"("p_room_id" "uuid", "p_member_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_assignment_room"("p_room_id" "uuid", "p_member_token" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."get_assignment_room"("p_room_id" "uuid", "p_member_token" "text") TO "authenticated";


--
-- Name: FUNCTION "get_assignment_room_initial_bill"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_assignment_room_initial_bill"("p_room_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_assignment_room_initial_bill"("p_room_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_assignment_room_initial_bill"("p_room_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "get_assignment_room_key"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_assignment_room_key"("p_room_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_assignment_room_key"("p_room_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_assignment_room_key"("p_room_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."get_assignment_room_ledger_completion"("p_room_id" "uuid", "p_member_token" "text") TO "authenticated";


--
-- Name: FUNCTION "get_device_approval"("p_request_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_device_approval"("p_request_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_device_approval"("p_request_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_device_approval"("p_request_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "get_expense_content_versions"("p_group_id" "uuid", "p_versions" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_expense_content_versions"("p_group_id" "uuid", "p_versions" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_expense_content_versions"("p_group_id" "uuid", "p_versions" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_expense_content_versions"("p_group_id" "uuid", "p_versions" "jsonb") TO "authenticated";


--
-- Name: FUNCTION "get_expense_contents"("p_group_id" "uuid", "p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_expense_contents"("p_group_id" "uuid", "p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_expense_contents"("p_group_id" "uuid", "p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_expense_contents"("p_group_id" "uuid", "p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) TO "authenticated";


--
-- Name: FUNCTION "get_expense_history"("p_expense_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_expense_history"("p_expense_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_expense_history"("p_expense_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_expense_history"("p_expense_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "get_group_keyring_state"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_group_keyring_state"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_group_keyring_state"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_group_keyring_state"("p_group_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "get_group_ledger_metadata"("p_group_id" "uuid", "p_chat_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_group_ledger_metadata"("p_group_id" "uuid", "p_chat_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_group_ledger_metadata"("p_group_id" "uuid", "p_chat_version" smallint) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_group_ledger_metadata"("p_group_id" "uuid", "p_chat_version" smallint) TO "authenticated";


--
-- Name: FUNCTION "get_group_pix"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_group_pix"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_group_pix"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_group_pix"("p_group_id" "uuid", "p_user_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "get_group_profile_photo"("p_group_id" "uuid", "p_photo_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_group_profile_photo"("p_group_id" "uuid", "p_photo_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_group_profile_photo"("p_group_id" "uuid", "p_photo_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "get_ledger_activity"("p_before_id" bigint, "p_limit" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_ledger_activity"("p_before_id" bigint, "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ledger_activity"("p_before_id" bigint, "p_limit" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_ledger_activity"("p_before_id" bigint, "p_limit" integer) TO "authenticated";


--
-- Name: FUNCTION "get_ledger_conversation"("p_group_id" "uuid", "p_message_before_created_at" timestamp with time zone, "p_message_before_id" "uuid", "p_event_before_created_at" timestamp with time zone, "p_event_before_id" bigint, "p_limit" integer, "p_chat_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_ledger_conversation"("p_group_id" "uuid", "p_message_before_created_at" timestamp with time zone, "p_message_before_id" "uuid", "p_event_before_created_at" timestamp with time zone, "p_event_before_id" bigint, "p_limit" integer, "p_chat_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ledger_conversation"("p_group_id" "uuid", "p_message_before_created_at" timestamp with time zone, "p_message_before_id" "uuid", "p_event_before_created_at" timestamp with time zone, "p_event_before_id" bigint, "p_limit" integer, "p_chat_version" smallint) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_ledger_conversation"("p_group_id" "uuid", "p_message_before_created_at" timestamp with time zone, "p_message_before_id" "uuid", "p_event_before_created_at" timestamp with time zone, "p_event_before_id" bigint, "p_limit" integer, "p_chat_version" smallint) TO "authenticated";


--
-- Name: FUNCTION "get_ledger_expense_context"("p_expense_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_ledger_expense_context"("p_expense_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ledger_expense_context"("p_expense_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_ledger_expense_context"("p_expense_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "get_ledger_settlement_group"("p_settlement_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_ledger_settlement_group"("p_settlement_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ledger_settlement_group"("p_settlement_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_ledger_settlement_group"("p_settlement_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "get_ledger_since"("p_group_id" "uuid", "p_after_seq" bigint, "p_limit" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_ledger_since"("p_group_id" "uuid", "p_after_seq" bigint, "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_ledger_since"("p_group_id" "uuid", "p_after_seq" bigint, "p_limit" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_ledger_since"("p_group_id" "uuid", "p_after_seq" bigint, "p_limit" integer) TO "authenticated";


--
-- Name: FUNCTION "get_my_expense_contents"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_my_expense_contents"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_expense_contents"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_expense_contents"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) TO "authenticated";


--
-- Name: FUNCTION "get_my_keyring_state"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_my_keyring_state"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_keyring_state"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_keyring_state"() TO "authenticated";


--
-- Name: FUNCTION "get_my_pix"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_my_pix"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_pix"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_pix"() TO "authenticated";


--
-- Name: FUNCTION "get_my_profile"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_my_profile"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_profile"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_profile"() TO "authenticated";


--
-- Name: FUNCTION "get_or_create_dm"("p_user_id" "uuid", "p_wraps" "jsonb", "p_group_id" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_or_create_dm"("p_user_id" "uuid", "p_wraps" "jsonb", "p_group_id" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_or_create_dm"("p_user_id" "uuid", "p_wraps" "jsonb", "p_group_id" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_or_create_dm"("p_user_id" "uuid", "p_wraps" "jsonb", "p_group_id" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "authenticated";


--
-- Name: FUNCTION "get_push_blockers"("p_actor_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_push_blockers"("p_actor_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_push_blockers"("p_actor_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "get_room_finalization_participants"("p_room_id" "uuid", "p_expected_revision" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_room_finalization_participants"("p_room_id" "uuid", "p_expected_revision" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_room_finalization_participants"("p_room_id" "uuid", "p_expected_revision" bigint) TO "service_role";
GRANT ALL ON FUNCTION "public"."get_room_finalization_participants"("p_room_id" "uuid", "p_expected_revision" bigint) TO "authenticated";


--
-- Name: FUNCTION "get_user_blocks"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_user_blocks"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_user_blocks"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_user_blocks"() TO "authenticated";


--
-- Name: FUNCTION "get_vendor_charges"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer, "p_wire_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_vendor_charges"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer, "p_wire_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_vendor_charges"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer, "p_wire_version" smallint) TO "authenticated";


--
-- Name: FUNCTION "get_vendor_charges_today"("p_confirmed_from" timestamp with time zone, "p_confirmed_until" timestamp with time zone, "p_before_confirmed_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_vendor_charges_today"("p_confirmed_from" timestamp with time zone, "p_confirmed_until" timestamp with time zone, "p_before_confirmed_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_vendor_charges_today"("p_confirmed_from" timestamp with time zone, "p_confirmed_until" timestamp with time zone, "p_before_confirmed_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) TO "authenticated";


--
-- Name: FUNCTION "handle_new_user"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."handle_new_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";


--
-- Name: FUNCTION "increment_rate_limit"("p_bucket" "text", "p_subject" "text", "p_limit" integer, "p_window_seconds" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."increment_rate_limit"("p_bucket" "text", "p_subject" "text", "p_limit" integer, "p_window_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."increment_rate_limit"("p_bucket" "text", "p_subject" "text", "p_limit" integer, "p_window_seconds" integer) TO "service_role";


--
-- Name: FUNCTION "invite_member"("p_group_id" "uuid", "p_user_id" "uuid", "p_wraps" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."invite_member"("p_group_id" "uuid", "p_user_id" "uuid", "p_wraps" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."invite_member"("p_group_id" "uuid", "p_user_id" "uuid", "p_wraps" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."invite_member"("p_group_id" "uuid", "p_user_id" "uuid", "p_wraps" "jsonb") TO "authenticated";


--
-- Name: FUNCTION "is_member"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."is_member"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_member"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "is_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."is_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_member_or_invited"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "is_reserved_handle"("p_handle" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."is_reserved_handle"("p_handle" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_reserved_handle"("p_handle" "text") TO "service_role";


--
-- Name: FUNCTION "issue_ledger_guest_claim"("p_guest_id" "uuid", "p_sealed_keyring" "bytea", "p_sealed_preview" "bytea", "p_expected_version_no" integer, "p_current_epoch" integer, "p_preview_schema" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."issue_ledger_guest_claim"("p_guest_id" "uuid", "p_sealed_keyring" "bytea", "p_sealed_preview" "bytea", "p_expected_version_no" integer, "p_current_epoch" integer, "p_preview_schema" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."issue_ledger_guest_claim"("p_guest_id" "uuid", "p_sealed_keyring" "bytea", "p_sealed_preview" "bytea", "p_expected_version_no" integer, "p_current_epoch" integer, "p_preview_schema" smallint) TO "authenticated";


--
-- Name: FUNCTION "join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") TO "service_role";


--
-- Name: FUNCTION "join_via_link"("p_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."join_via_link"("p_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."join_via_link"("p_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."join_via_link"("p_token" "text") TO "authenticated";


--
-- Name: FUNCTION "leave_group"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."leave_group"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."leave_group"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."leave_group"("p_group_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "ledger_event_json"("p_event_id" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."ledger_event_json"("p_event_id" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ledger_event_json"("p_event_id" bigint) TO "service_role";


--
-- Name: FUNCTION "ledger_group_metadata_json"("p_group_id" "uuid", "p_viewer" "uuid", "p_chat_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."ledger_group_metadata_json"("p_group_id" "uuid", "p_viewer" "uuid", "p_chat_version" smallint) FROM PUBLIC;


--
-- Name: FUNCTION "ledger_me_json"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."ledger_me_json"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ledger_me_json"("p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "ledger_user_profile_json"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."ledger_user_profile_json"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ledger_user_profile_json"("p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "list_account_key_backups"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_account_key_backups"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_account_key_backups"() TO "service_role";
GRANT ALL ON FUNCTION "public"."list_account_key_backups"() TO "authenticated";


--
-- Name: FUNCTION "list_device_approval_requests"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_device_approval_requests"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_device_approval_requests"() TO "service_role";
GRANT ALL ON FUNCTION "public"."list_device_approval_requests"() TO "authenticated";


--
-- Name: FUNCTION "list_hosted_assignment_rooms"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_hosted_assignment_rooms"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_hosted_assignment_rooms"() TO "service_role";
GRANT ALL ON FUNCTION "public"."list_hosted_assignment_rooms"() TO "authenticated";


--
-- Name: FUNCTION "list_my_devices"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_my_devices"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_my_devices"() TO "service_role";
GRANT ALL ON FUNCTION "public"."list_my_devices"() TO "authenticated";


--
-- Name: FUNCTION "list_my_open_assignment_rooms"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_my_open_assignment_rooms"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_my_open_assignment_rooms"() TO "service_role";
GRANT ALL ON FUNCTION "public"."list_my_open_assignment_rooms"() TO "authenticated";


--
-- Name: FUNCTION "list_open_assignment_rooms"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."list_open_assignment_rooms"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_open_assignment_rooms"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."list_open_assignment_rooms"("p_group_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "lock_group"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."lock_group"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."lock_group"("p_group_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "lookup_user_by_handle"("p_handle" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."lookup_user_by_handle"("p_handle" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."lookup_user_by_handle"("p_handle" "text") TO "service_role";


--
-- Name: FUNCTION "mark_read"("p_group_id" "uuid", "p_last_read_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."mark_read"("p_group_id" "uuid", "p_last_read_message_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mark_read"("p_group_id" "uuid", "p_last_read_message_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."mark_read"("p_group_id" "uuid", "p_last_read_message_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "mark_report_notified"("p_report_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."mark_report_notified"("p_report_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mark_report_notified"("p_report_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "next_ledger_seq"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."next_ledger_seq"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."next_ledger_seq"("p_group_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "preview_invite_link"("p_token" "text", "p_preview_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."preview_invite_link"("p_token" "text", "p_preview_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."preview_invite_link"("p_token" "text", "p_preview_version" smallint) TO "anon";
GRANT ALL ON FUNCTION "public"."preview_invite_link"("p_token" "text", "p_preview_version" smallint) TO "authenticated";


--
-- Name: FUNCTION "purge_realtime_message"("p_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."purge_realtime_message"("p_message_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."purge_realtime_message"("p_message_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "put_group_pix"("p_group_id" "uuid", "p_epoch" integer, "p_ct" "bytea", "p_own_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."put_group_pix"("p_group_id" "uuid", "p_epoch" integer, "p_ct" "bytea", "p_own_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."put_group_pix"("p_group_id" "uuid", "p_epoch" integer, "p_ct" "bytea", "p_own_ct" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."put_group_pix"("p_group_id" "uuid", "p_epoch" integer, "p_ct" "bytea", "p_own_ct" "bytea") TO "authenticated";


--
-- Name: FUNCTION "put_my_pix"("p_ct" "bytea", "p_account_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."put_my_pix"("p_ct" "bytea", "p_account_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."put_my_pix"("p_ct" "bytea", "p_account_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."put_my_pix"("p_ct" "bytea", "p_account_generation" integer) TO "authenticated";


--
-- Name: FUNCTION "read_apple_credential_for_revocation"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."read_apple_credential_for_revocation"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."read_apple_credential_for_revocation"("p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "read_report_chat_binding"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."read_report_chat_binding"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_message_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."read_report_chat_binding"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_message_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "record_vendor_charge"("p_charge_id" "uuid", "p_account_generation" integer, "p_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."record_vendor_charge"("p_charge_id" "uuid", "p_account_generation" integer, "p_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_vendor_charge"("p_charge_id" "uuid", "p_account_generation" integer, "p_ct" "bytea") TO "authenticated";


--
-- Name: FUNCTION "redeem_assignment_room_ledger_guest"("p_room_id" "uuid", "p_member_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."redeem_assignment_room_ledger_guest"("p_room_id" "uuid", "p_member_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."redeem_assignment_room_ledger_guest"("p_room_id" "uuid", "p_member_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."redeem_assignment_room_ledger_guest"("p_room_id" "uuid", "p_member_token" "text") TO "authenticated";


--
-- Name: FUNCTION "redeem_ledger_guest_claim"("p_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."redeem_ledger_guest_claim"("p_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."redeem_ledger_guest_claim"("p_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."redeem_ledger_guest_claim"("p_token" "text") TO "authenticated";


--
-- Name: FUNCTION "refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."refresh_assignment_room_member"("p_room_id" "uuid", "p_member_token" "text") TO "authenticated";


--
-- Name: FUNCTION "register_account_keys"("p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_device_label" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."register_account_keys"("p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_device_label" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."register_account_keys"("p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_device_label" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."register_account_keys"("p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_device_label" "text") TO "authenticated";


--
-- Name: FUNCTION "register_device"("p_label" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."register_device"("p_label" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."register_device"("p_label" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."register_device"("p_label" "text") TO "authenticated";


--
-- Name: FUNCTION "remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") TO "authenticated";


--
-- Name: FUNCTION "remove_member"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."remove_member"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."remove_member"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."remove_member"("p_group_id" "uuid", "p_user_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "report_content"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_reason" "text", "p_message_id" "uuid", "p_details" "text", "p_message_snapshot" "text", "p_commitment" "bytea", "p_ct_digest" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."report_content"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_reason" "text", "p_message_id" "uuid", "p_details" "text", "p_message_snapshot" "text", "p_commitment" "bytea", "p_ct_digest" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."report_content"("p_reporter_id" "uuid", "p_target_user_id" "uuid", "p_reason" "text", "p_message_id" "uuid", "p_details" "text", "p_message_snapshot" "text", "p_commitment" "bytea", "p_ct_digest" "bytea") TO "service_role";


--
-- Name: FUNCTION "reserve_group_id"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."reserve_group_id"("p_group_id" "uuid") FROM PUBLIC;


--
-- Name: FUNCTION "resolve_ledger_guest_claim"("p_token" "text", "p_preview_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."resolve_ledger_guest_claim"("p_token" "text", "p_preview_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."resolve_ledger_guest_claim"("p_token" "text", "p_preview_version" smallint) TO "anon";
GRANT ALL ON FUNCTION "public"."resolve_ledger_guest_claim"("p_token" "text", "p_preview_version" smallint) TO "authenticated";


--
-- Name: FUNCTION "resolve_report"("p_report_id" "uuid", "p_status" "text", "p_note" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."resolve_report"("p_report_id" "uuid", "p_status" "text", "p_note" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."resolve_report"("p_report_id" "uuid", "p_status" "text", "p_note" "text") TO "service_role";


--
-- Name: FUNCTION "respond_device_approval"("p_request_id" "uuid", "p_approver_nonce" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."respond_device_approval"("p_request_id" "uuid", "p_approver_nonce" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."respond_device_approval"("p_request_id" "uuid", "p_approver_nonce" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."respond_device_approval"("p_request_id" "uuid", "p_approver_nonce" "bytea") TO "authenticated";


--
-- Name: FUNCTION "retire_closed_bot_group"("p_group_id" "uuid", "p_expected_ledger_version" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."retire_closed_bot_group"("p_group_id" "uuid", "p_expected_ledger_version" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."retire_closed_bot_group"("p_group_id" "uuid", "p_expected_ledger_version" bigint) TO "service_role";


--
-- Name: FUNCTION "reveal_device_approval"("p_request_id" "uuid", "p_ephemeral_public_key" "bytea", "p_requester_nonce" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."reveal_device_approval"("p_request_id" "uuid", "p_ephemeral_public_key" "bytea", "p_requester_nonce" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reveal_device_approval"("p_request_id" "uuid", "p_ephemeral_public_key" "bytea", "p_requester_nonce" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."reveal_device_approval"("p_request_id" "uuid", "p_ephemeral_public_key" "bytea", "p_requester_nonce" "bytea") TO "authenticated";


--
-- Name: FUNCTION "revoke_device"("p_device_id" "uuid", "p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_expected_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."revoke_device"("p_device_id" "uuid", "p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_expected_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."revoke_device"("p_device_id" "uuid", "p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_expected_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."revoke_device"("p_device_id" "uuid", "p_identity_public_key" "bytea", "p_encryption_public_key" "bytea", "p_endorsement" "bytea", "p_expected_generation" integer) TO "authenticated";


--
-- Name: FUNCTION "revoke_ledger_guest_claim"("p_guest_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."revoke_ledger_guest_claim"("p_guest_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."revoke_ledger_guest_claim"("p_guest_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."revoke_ledger_guest_claim"("p_guest_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "room_ledger_version_fields"("p_args" "jsonb", "p_extra_keys" "text"[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."room_ledger_version_fields"("p_args" "jsonb", "p_extra_keys" "text"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."room_ledger_version_fields"("p_args" "jsonb", "p_extra_keys" "text"[]) TO "service_role";


--
-- Name: FUNCTION "room_participant_routes_to_account"("p_room_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."room_participant_routes_to_account"("p_room_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."room_participant_routes_to_account"("p_room_id" "uuid", "p_user_id" "uuid") TO "service_role";


--
-- Name: FUNCTION "rotate_assignment_room_join"("p_room_id" "uuid", "p_join_token" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."rotate_assignment_room_join"("p_room_id" "uuid", "p_join_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rotate_assignment_room_join"("p_room_id" "uuid", "p_join_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."rotate_assignment_room_join"("p_room_id" "uuid", "p_join_token" "text") TO "authenticated";


--
-- Name: FUNCTION "rotate_group_epoch"("p_group_id" "uuid", "p_expected_epoch" integer, "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."rotate_group_epoch"("p_group_id" "uuid", "p_expected_epoch" integer, "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rotate_group_epoch"("p_group_id" "uuid", "p_expected_epoch" integer, "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."rotate_group_epoch"("p_group_id" "uuid", "p_expected_epoch" integer, "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "authenticated";


--
-- Name: FUNCTION "sealed_assignment_room_snapshot"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."sealed_assignment_room_snapshot"("p_room_id" "uuid", "p_self_participant_id" "uuid", "p_host" boolean) FROM PUBLIC;


--
-- Name: FUNCTION "sealed_assignment_room_summary"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."sealed_assignment_room_summary"("p_room_id" "uuid") FROM PUBLIC;


--
-- Name: FUNCTION "sealed_chat_message_json"("p_message_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."sealed_chat_message_json"("p_message_id" "uuid") FROM PUBLIC;


--
-- Name: FUNCTION "sealed_room_opened_payload"("p_room_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."sealed_room_opened_payload"("p_room_id" "uuid") FROM PUBLIC;


--
-- Name: TABLE "vendor_charges"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."vendor_charges" TO "service_role";


--
-- Name: FUNCTION "sealed_vendor_charge_json"("p_charge" "public"."vendor_charges"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."sealed_vendor_charge_json"("p_charge" "public"."vendor_charges") FROM PUBLIC;


--
-- Name: FUNCTION "send_message"("p_client_id" "uuid", "p_group_id" "uuid", "p_epoch" integer, "p_sender_generation" integer, "p_ct" "bytea", "p_commitment" "bytea", "p_signature" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."send_message"("p_client_id" "uuid", "p_group_id" "uuid", "p_epoch" integer, "p_sender_generation" integer, "p_ct" "bytea", "p_commitment" "bytea", "p_signature" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."send_message"("p_client_id" "uuid", "p_group_id" "uuid", "p_epoch" integer, "p_sender_generation" integer, "p_ct" "bytea", "p_commitment" "bytea", "p_signature" "bytea") TO "authenticated";


--
-- Name: FUNCTION "send_nudge"("p_group_id" "uuid", "p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."send_nudge"("p_group_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."send_nudge"("p_group_id" "uuid", "p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."send_nudge"("p_group_id" "uuid", "p_user_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint) TO "service_role";
GRANT ALL ON FUNCTION "public"."set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint) TO "anon";
GRANT ALL ON FUNCTION "public"."set_assignment_room_claim"("p_room_id" "uuid", "p_member_token" "text", "p_item_id" "uuid", "p_participant_id" "uuid", "p_expected_item_revision" bigint, "p_ticks" bigint) TO "authenticated";


--
-- Name: FUNCTION "set_assignment_room_item_claims"("p_room_id" "uuid", "p_item_id" "uuid", "p_expected_item_revision" bigint, "p_claims" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."set_assignment_room_item_claims"("p_room_id" "uuid", "p_item_id" "uuid", "p_expected_item_revision" bigint, "p_claims" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_assignment_room_item_claims"("p_room_id" "uuid", "p_item_id" "uuid", "p_expected_item_revision" bigint, "p_claims" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."set_assignment_room_item_claims"("p_room_id" "uuid", "p_item_id" "uuid", "p_expected_item_revision" bigint, "p_claims" "jsonb") TO "authenticated";


--
-- Name: FUNCTION "set_group_avatar"("p_group_id" "uuid", "p_expected_profile_revision" integer, "p_profile_epoch" integer, "p_profile_ct" "bytea", "p_photo_id" "uuid", "p_photo_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."set_group_avatar"("p_group_id" "uuid", "p_expected_profile_revision" integer, "p_profile_epoch" integer, "p_profile_ct" "bytea", "p_photo_id" "uuid", "p_photo_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_group_avatar"("p_group_id" "uuid", "p_expected_profile_revision" integer, "p_profile_epoch" integer, "p_profile_ct" "bytea", "p_photo_id" "uuid", "p_photo_ct" "bytea") TO "authenticated";


--
-- Name: FUNCTION "set_updated_at"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."set_updated_at"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "service_role";


--
-- Name: FUNCTION "store_account_key_backup"("p_generation" integer, "p_credential_id_digest" "bytea", "p_sealed_bundle" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."store_account_key_backup"("p_generation" integer, "p_credential_id_digest" "bytea", "p_sealed_bundle" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."store_account_key_backup"("p_generation" integer, "p_credential_id_digest" "bytea", "p_sealed_bundle" "bytea") TO "service_role";
GRANT ALL ON FUNCTION "public"."store_account_key_backup"("p_generation" integer, "p_credential_id_digest" "bytea", "p_sealed_bundle" "bytea") TO "authenticated";


--
-- Name: FUNCTION "store_apple_credential"("p_user_id" "uuid", "p_apple_subject" "text", "p_refresh_token_encrypted" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."store_apple_credential"("p_user_id" "uuid", "p_apple_subject" "text", "p_refresh_token_encrypted" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."store_apple_credential"("p_user_id" "uuid", "p_apple_subject" "text", "p_refresh_token_encrypted" "text") TO "service_role";


--
-- Name: FUNCTION "store_keyring_wraps"("p_group_id" "uuid", "p_actor" "uuid", "p_wraps" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."store_keyring_wraps"("p_group_id" "uuid", "p_actor" "uuid", "p_wraps" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."store_keyring_wraps"("p_group_id" "uuid", "p_actor" "uuid", "p_wraps" "jsonb") TO "service_role";


--
-- Name: FUNCTION "touch_device"("p_device_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."touch_device"("p_device_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."touch_device"("p_device_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."touch_device"("p_device_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "try_charge_group_departure"("p_group_id" "uuid", "p_actor" "uuid", "p_bucket" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."try_charge_group_departure"("p_group_id" "uuid", "p_actor" "uuid", "p_bucket" "text") FROM PUBLIC;


--
-- Name: FUNCTION "unarchive_group"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."unarchive_group"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."unarchive_group"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."unarchive_group"("p_group_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "unblock_user"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."unblock_user"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."unblock_user"("p_user_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."unblock_user"("p_user_id" "uuid") TO "authenticated";


--
-- Name: FUNCTION "update_profile"("p_name" "text", "p_handle" "text", "p_notification_preferences" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."update_profile"("p_name" "text", "p_handle" "text", "p_notification_preferences" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_profile"("p_name" "text", "p_handle" "text", "p_notification_preferences" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."update_profile"("p_name" "text", "p_handle" "text", "p_notification_preferences" "jsonb") TO "authenticated";


--
-- Name: FUNCTION "upload_self_wraps"("p_group_id" "uuid", "p_wraps" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."upload_self_wraps"("p_group_id" "uuid", "p_wraps" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."upload_self_wraps"("p_group_id" "uuid", "p_wraps" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."upload_self_wraps"("p_group_id" "uuid", "p_wraps" "jsonb") TO "authenticated";


--
-- Name: TABLE "assignment_room_access"; Type: ACL; Schema: guest_credentials; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "guest_credentials"."assignment_room_access" TO "service_role";


--
-- Name: TABLE "assignment_room_members"; Type: ACL; Schema: guest_credentials; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "guest_credentials"."assignment_room_members" TO "service_role";


--
-- Name: TABLE "account_devices"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."account_devices" TO "service_role";


--
-- Name: TABLE "account_key_backups"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."account_key_backups" TO "service_role";


--
-- Name: TABLE "account_keys"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."account_keys" TO "service_role";


--
-- Name: TABLE "apple_sign_in_credentials"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."apple_sign_in_credentials" TO "service_role";


--
-- Name: TABLE "assignment_room_claims"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."assignment_room_claims" TO "service_role";


--
-- Name: TABLE "assignment_room_items"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."assignment_room_items" TO "service_role";


--
-- Name: TABLE "assignment_room_participants"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."assignment_room_participants" TO "service_role";


--
-- Name: TABLE "assignment_rooms"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."assignment_rooms" TO "service_role";


--
-- Name: TABLE "chat_messages"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."chat_messages" TO "service_role";


--
-- Name: TABLE "conversation_reads"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."conversation_reads" TO "service_role";


--
-- Name: TABLE "device_approval_requests"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."device_approval_requests" TO "service_role";


--
-- Name: TABLE "dm_opt_outs"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."dm_opt_outs" TO "service_role";


--
-- Name: TABLE "group_epochs"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_epochs" TO "service_role";


--
-- Name: TABLE "group_events"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_events" TO "service_role";


--
-- Name: SEQUENCE "group_events_id_seq"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON SEQUENCE "public"."group_events_id_seq" TO "service_role";


--
-- Name: TABLE "group_invite_links"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_invite_links" TO "service_role";


--
-- Name: TABLE "group_member_departures"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_member_departures" TO "service_role";


--
-- Name: TABLE "group_member_exclusions"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_member_exclusions" TO "service_role";


--
-- Name: TABLE "group_member_pix"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_member_pix" TO "service_role";


--
-- Name: TABLE "group_members"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."group_members" TO "service_role";


--
-- Name: TABLE "groups"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."groups" TO "service_role";


--
-- Name: TABLE "keyring_discards"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."keyring_discards" TO "service_role";


--
-- Name: TABLE "keyring_wraps"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."keyring_wraps" TO "service_role";


--
-- Name: TABLE "ledger_expense_versions"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."ledger_expense_versions" TO "service_role";


--
-- Name: TABLE "ledger_expenses"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."ledger_expenses" TO "service_role";


--
-- Name: TABLE "ledger_guests"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."ledger_guests" TO "service_role";


--
-- Name: TABLE "ledger_membership_facts"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."ledger_membership_facts" TO "service_role";


--
-- Name: TABLE "ledger_settlements"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."ledger_settlements" TO "service_role";


--
-- Name: TABLE "push_subscriptions"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."push_subscriptions" TO "service_role";


--
-- Name: TABLE "rate_limit_counters"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."rate_limit_counters" TO "service_role";


--
-- Name: TABLE "reports"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."reports" TO "service_role";


--
-- Name: TABLE "user_blocks"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."user_blocks" TO "service_role";


--
-- Name: TABLE "users"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."users" TO "service_role";


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES  TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES  TO "service_role";


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS  TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS  TO "service_role";


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES  TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES  TO "service_role";

COMMIT;
