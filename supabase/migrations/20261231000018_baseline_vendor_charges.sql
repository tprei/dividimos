-- Initial schema of the end-to-end encrypted ledger: vendor charges.

BEGIN;

SET LOCAL check_function_bodies = false;

SELECT pg_catalog.set_config('search_path', '', true);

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
-- Name: vendor_charges vendor_charges_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."vendor_charges"
    ADD CONSTRAINT "vendor_charges_pkey" PRIMARY KEY ("id");


--
-- Name: vendor_charges_user_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX "vendor_charges_user_idx" ON "public"."vendor_charges" USING "btree" ("user_id", "created_at" DESC);


--
-- Name: vendor_charges; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."vendor_charges" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "vendor_charges"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."vendor_charges" TO "service_role";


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
-- Name: FUNCTION "cancel_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."cancel_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cancel_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) TO "authenticated";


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
-- Name: FUNCTION "confirm_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."confirm_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."confirm_vendor_charge"("p_charge_id" "uuid", "p_wire_version" smallint) TO "authenticated";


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
-- Name: FUNCTION "get_vendor_charges"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer, "p_wire_version" smallint); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_vendor_charges"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer, "p_wire_version" smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_vendor_charges"("p_before_created_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer, "p_wire_version" smallint) TO "authenticated";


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
-- Name: FUNCTION "get_vendor_charges_today"("p_confirmed_from" timestamp with time zone, "p_confirmed_until" timestamp with time zone, "p_before_confirmed_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_vendor_charges_today"("p_confirmed_from" timestamp with time zone, "p_confirmed_until" timestamp with time zone, "p_before_confirmed_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_vendor_charges_today"("p_confirmed_from" timestamp with time zone, "p_confirmed_until" timestamp with time zone, "p_before_confirmed_at" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) TO "authenticated";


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
-- Name: FUNCTION "record_vendor_charge"("p_charge_id" "uuid", "p_account_generation" integer, "p_ct" "bytea"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."record_vendor_charge"("p_charge_id" "uuid", "p_account_generation" integer, "p_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_vendor_charge"("p_charge_id" "uuid", "p_account_generation" integer, "p_ct" "bytea") TO "authenticated";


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
-- Name: FUNCTION "sealed_vendor_charge_json"("p_charge" "public"."vendor_charges"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."sealed_vendor_charge_json"("p_charge" "public"."vendor_charges") FROM PUBLIC;

COMMIT;
