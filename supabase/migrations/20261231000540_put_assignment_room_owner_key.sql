CREATE FUNCTION public.put_assignment_room_owner_key(p_room_id uuid, p_ct bytea, p_account_generation integer, p_expected_ct bytea) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_room public.assignment_rooms%ROWTYPE;
BEGIN
  IF p_room_id IS NULL OR p_ct IS NULL OR octet_length(p_ct) NOT BETWEEN 1 AND 256
    OR p_account_generation IS NULL OR p_account_generation < 1 OR p_expected_ct IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  -- Account-key writers take this lock before they supersede a generation, so the
  -- active check below is final for this transaction.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));

  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_account_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  IF v_room.room_owner_key_ct = p_ct THEN
    RETURN;
  END IF;
  IF v_room.room_owner_key_ct IS DISTINCT FROM p_expected_ct THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  UPDATE public.assignment_rooms SET room_owner_key_ct = p_ct WHERE id = p_room_id;
END;
$$;

ALTER FUNCTION public.put_assignment_room_owner_key(uuid, bytea, integer, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.put_assignment_room_owner_key(uuid, bytea, integer, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.put_assignment_room_owner_key(uuid, bytea, integer, bytea) FROM anon;
GRANT EXECUTE ON FUNCTION public.put_assignment_room_owner_key(uuid, bytea, integer, bytea) TO authenticated;
GRANT EXECUTE ON FUNCTION public.put_assignment_room_owner_key(uuid, bytea, integer, bytea) TO service_role;
