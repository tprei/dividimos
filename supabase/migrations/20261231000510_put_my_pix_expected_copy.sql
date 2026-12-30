CREATE FUNCTION public.put_my_pix(p_ct bytea, p_account_generation integer, p_owner_id uuid, p_expected_ct bytea) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_stored bytea;
BEGIN
  IF p_ct IS NULL OR octet_length(p_ct) NOT BETWEEN 1 AND 1024
    OR p_account_generation IS NULL OR p_account_generation < 1 OR p_owner_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  -- Another tab can sign in as someone else after the key was sealed, and the
  -- request then carries that account's token.
  IF p_owner_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;

  -- Account-key writers take this lock before they supersede a generation, so the
  -- active check below is final for this transaction.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));

  SELECT pix_ct INTO v_stored FROM public.users WHERE id = v_actor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_account_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  IF v_stored = p_ct THEN
    RETURN;
  END IF;
  IF v_stored IS DISTINCT FROM p_expected_ct THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'pix_changed';
  END IF;

  UPDATE public.users SET pix_ct = p_ct, updated_at = now() WHERE id = v_actor;
  -- A changed own key invalidates every sealed sharing row in the same
  -- transaction so no group keeps displaying the previous key.
  DELETE FROM public.group_member_pix WHERE user_id = v_actor;
END;
$$;

ALTER FUNCTION public.put_my_pix(bytea, integer, uuid, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.put_my_pix(bytea, integer, uuid, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.put_my_pix(bytea, integer, uuid, bytea) FROM anon;
GRANT EXECUTE ON FUNCTION public.put_my_pix(bytea, integer, uuid, bytea) TO authenticated;
GRANT EXECUTE ON FUNCTION public.put_my_pix(bytea, integer, uuid, bytea) TO service_role;
