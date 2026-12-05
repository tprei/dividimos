SET lock_timeout = '5s';

CREATE FUNCTION public.get_my_pix() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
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

CREATE FUNCTION public.get_group_pix(p_group_id uuid, p_user_id uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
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

ALTER TABLE public.users VALIDATE CONSTRAINT users_pix_ct_bounds;

ALTER TABLE public.group_member_pix VALIDATE CONSTRAINT group_member_pix_ct_bounds;

CREATE OR REPLACE FUNCTION public.complete_keyed_onboarding(p_handle text, p_name text, p_pix_ct bytea) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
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
$$;

CREATE FUNCTION public.put_group_pix(p_group_id uuid, p_epoch integer, p_ct bytea, p_own_ct bytea) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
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

CREATE FUNCTION public.put_my_pix(p_ct bytea, p_account_generation integer) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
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

REVOKE ALL ON FUNCTION public.get_my_pix() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_my_pix() TO authenticated;

REVOKE ALL ON FUNCTION public.get_group_pix(uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_group_pix(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.complete_keyed_onboarding(text, text, bytea) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.complete_keyed_onboarding(text, text, bytea) TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.complete_keyed_onboarding(text, text, bytea) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.complete_keyed_onboarding(text, text, bytea) TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.put_group_pix(uuid, integer, bytea, bytea) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.put_group_pix(uuid, integer, bytea, bytea) TO authenticated;

REVOKE ALL ON FUNCTION public.ledger_me_json(uuid) FROM public;

REVOKE ALL ON FUNCTION public.update_profile(text, text, jsonb) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.update_profile(text, text, jsonb)
  TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.put_my_pix(bytea, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.put_my_pix(bytea, integer) TO authenticated;
