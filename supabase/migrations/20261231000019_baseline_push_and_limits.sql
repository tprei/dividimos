-- Initial schema of the end-to-end encrypted ledger: push subscriptions, Apple credentials, rate limits, and the default privileges restored once every object exists.

BEGIN;

SET LOCAL check_function_bodies = false;

SELECT pg_catalog.set_config('search_path', '', true);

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
-- Name: apple_sign_in_credentials apple_sign_in_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."apple_sign_in_credentials"
    ADD CONSTRAINT "apple_sign_in_credentials_pkey" PRIMARY KEY ("user_id");


--
-- Name: apple_sign_in_credentials; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."apple_sign_in_credentials" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "apple_sign_in_credentials"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."apple_sign_in_credentials" TO "service_role";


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
-- Name: push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."push_subscriptions" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "push_subscriptions"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."push_subscriptions" TO "service_role";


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
-- Name: rate_limit_counters rate_limit_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."rate_limit_counters"
    ADD CONSTRAINT "rate_limit_counters_pkey" PRIMARY KEY ("bucket", "subject");


--
-- Name: rate_limit_counters; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."rate_limit_counters" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "rate_limit_counters"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."rate_limit_counters" TO "service_role";


--
-- Name: apple_sign_in_credentials apple_sign_in_credentials_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."apple_sign_in_credentials"
    ADD CONSTRAINT "apple_sign_in_credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


--
-- Name: push_subscriptions push_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE;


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
-- Name: FUNCTION "claim_push_subscription"("p_user_id" "uuid", "p_channel" "text", "p_endpoint_digest" "bytea", "p_subscription_encrypted" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."claim_push_subscription"("p_user_id" "uuid", "p_channel" "text", "p_endpoint_digest" "bytea", "p_subscription_encrypted" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_push_subscription"("p_user_id" "uuid", "p_channel" "text", "p_endpoint_digest" "bytea", "p_subscription_encrypted" "text") TO "service_role";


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
-- Name: FUNCTION "cleanup_expired_rate_limit_counters"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."cleanup_expired_rate_limit_counters"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cleanup_expired_rate_limit_counters"() TO "service_role";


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
-- Name: FUNCTION "consume_ai_request"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."consume_ai_request"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."consume_ai_request"("p_user_id" "uuid") TO "service_role";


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
-- Name: FUNCTION "delete_apple_credential"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."delete_apple_credential"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_apple_credential"("p_user_id" "uuid") TO "service_role";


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
-- Name: FUNCTION "get_push_blockers"("p_actor_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_push_blockers"("p_actor_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_push_blockers"("p_actor_id" "uuid") TO "service_role";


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
-- Name: FUNCTION "increment_rate_limit"("p_bucket" "text", "p_subject" "text", "p_limit" integer, "p_window_seconds" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."increment_rate_limit"("p_bucket" "text", "p_subject" "text", "p_limit" integer, "p_window_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."increment_rate_limit"("p_bucket" "text", "p_subject" "text", "p_limit" integer, "p_window_seconds" integer) TO "service_role";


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
-- Name: FUNCTION "read_apple_credential_for_revocation"("p_user_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."read_apple_credential_for_revocation"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."read_apple_credential_for_revocation"("p_user_id" "uuid") TO "service_role";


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
-- Name: FUNCTION "store_apple_credential"("p_user_id" "uuid", "p_apple_subject" "text", "p_refresh_token_encrypted" "text"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."store_apple_credential"("p_user_id" "uuid", "p_apple_subject" "text", "p_refresh_token_encrypted" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."store_apple_credential"("p_user_id" "uuid", "p_apple_subject" "text", "p_refresh_token_encrypted" "text") TO "service_role";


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
