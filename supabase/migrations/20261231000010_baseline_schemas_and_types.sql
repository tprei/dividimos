-- Initial schema of the end-to-end encrypted ledger: schemas, enum types and the default privileges revoked while objects are created.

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

COMMIT;
