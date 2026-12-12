-- Initial schema of the end-to-end encrypted ledger: group keyring wraps and epoch rotation.

BEGIN;

SET LOCAL check_function_bodies = false;

SELECT pg_catalog.set_config('search_path', '', true);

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
-- Name: keyring_discards keyring_discards_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_discards"
    ADD CONSTRAINT "keyring_discards_pkey" PRIMARY KEY ("group_id", "user_id", "generation", "fulfilled_by");


--
-- Name: keyring_discards; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."keyring_discards" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "keyring_discards"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."keyring_discards" TO "service_role";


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
-- Name: keyring_wraps keyring_wraps_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY "public"."keyring_wraps"
    ADD CONSTRAINT "keyring_wraps_pkey" PRIMARY KEY ("group_id", "epoch", "recipient_id", "recipient_generation");


--
-- Name: keyring_wraps; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE "public"."keyring_wraps" ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE "keyring_wraps"; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE "public"."keyring_wraps" TO "service_role";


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
-- Name: FUNCTION "assert_epoch_proof_creator"("p_actor" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_epoch_proof_creator"("p_actor" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_epoch_proof_creator"("p_actor" "uuid", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "service_role";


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
-- Name: FUNCTION "assert_keyring_wraps_complete"("p_group_id" "uuid", "p_epoch" integer, "p_wraps" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."assert_keyring_wraps_complete"("p_group_id" "uuid", "p_epoch" integer, "p_wraps" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."assert_keyring_wraps_complete"("p_group_id" "uuid", "p_epoch" integer, "p_wraps" "jsonb") TO "service_role";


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
-- Name: FUNCTION "discard_my_wraps"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."discard_my_wraps"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."discard_my_wraps"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."discard_my_wraps"("p_group_id" "uuid") TO "authenticated";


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
-- Name: FUNCTION "flag_group_keyring_rotation"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."flag_group_keyring_rotation"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."flag_group_keyring_rotation"("p_group_id" "uuid") TO "service_role";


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
-- Name: FUNCTION "fulfill_reshare"("p_group_id" "uuid", "p_user_id" "uuid", "p_generation" integer, "p_wraps" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."fulfill_reshare"("p_group_id" "uuid", "p_user_id" "uuid", "p_generation" integer, "p_wraps" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."fulfill_reshare"("p_group_id" "uuid", "p_user_id" "uuid", "p_generation" integer, "p_wraps" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."fulfill_reshare"("p_group_id" "uuid", "p_user_id" "uuid", "p_generation" integer, "p_wraps" "jsonb") TO "authenticated";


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
-- Name: FUNCTION "get_group_keyring_state"("p_group_id" "uuid"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_group_keyring_state"("p_group_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_group_keyring_state"("p_group_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_group_keyring_state"("p_group_id" "uuid") TO "authenticated";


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
-- Name: FUNCTION "get_my_keyring_state"(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."get_my_keyring_state"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_my_keyring_state"() TO "service_role";
GRANT ALL ON FUNCTION "public"."get_my_keyring_state"() TO "authenticated";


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
-- Name: FUNCTION "rotate_group_epoch"("p_group_id" "uuid", "p_expected_epoch" integer, "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."rotate_group_epoch"("p_group_id" "uuid", "p_expected_epoch" integer, "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rotate_group_epoch"("p_group_id" "uuid", "p_expected_epoch" integer, "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "service_role";
GRANT ALL ON FUNCTION "public"."rotate_group_epoch"("p_group_id" "uuid", "p_expected_epoch" integer, "p_wraps" "jsonb", "p_commitment" "bytea", "p_signature" "bytea", "p_creator_generation" integer) TO "authenticated";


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
-- Name: FUNCTION "store_keyring_wraps"("p_group_id" "uuid", "p_actor" "uuid", "p_wraps" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."store_keyring_wraps"("p_group_id" "uuid", "p_actor" "uuid", "p_wraps" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."store_keyring_wraps"("p_group_id" "uuid", "p_actor" "uuid", "p_wraps" "jsonb") TO "service_role";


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
-- Name: FUNCTION "upload_self_wraps"("p_group_id" "uuid", "p_wraps" "jsonb"); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION "public"."upload_self_wraps"("p_group_id" "uuid", "p_wraps" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."upload_self_wraps"("p_group_id" "uuid", "p_wraps" "jsonb") TO "service_role";
GRANT ALL ON FUNCTION "public"."upload_self_wraps"("p_group_id" "uuid", "p_wraps" "jsonb") TO "authenticated";

COMMIT;
