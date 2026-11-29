CREATE FUNCTION public.put_my_pix(p_ct bytea) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_changed boolean;
BEGIN
  IF p_ct IS NULL OR octet_length(p_ct) NOT BETWEEN 1 AND 1024 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT pix_ct IS DISTINCT FROM p_ct INTO v_changed FROM public.users WHERE id = v_actor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  UPDATE public.users SET pix_ct = p_ct, updated_at = now() WHERE id = v_actor;
  -- A changed own key invalidates every sealed sharing row in the same
  -- transaction so no group keeps displaying the previous key.
  IF v_changed THEN
    DELETE FROM public.group_member_pix WHERE user_id = v_actor;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.put_my_pix(bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.put_my_pix(bytea) TO authenticated;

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

REVOKE ALL ON FUNCTION public.get_my_pix() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_pix() TO authenticated;

CREATE FUNCTION public.put_group_pix(p_group_id uuid, p_epoch integer, p_ct bytea) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group public.groups%ROWTYPE;
BEGIN
  IF p_ct IS NULL OR octet_length(p_ct) NOT BETWEEN 1 AND 1024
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

  INSERT INTO public.group_member_pix AS p (group_id, user_id, epoch, ct, updated_at)
    VALUES (p_group_id, v_actor, p_epoch, p_ct, now())
    ON CONFLICT (group_id, user_id) DO UPDATE SET
      epoch = EXCLUDED.epoch, ct = EXCLUDED.ct, updated_at = EXCLUDED.updated_at;
END;
$$;

REVOKE ALL ON FUNCTION public.put_group_pix(uuid, integer, bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.put_group_pix(uuid, integer, bytea) TO authenticated;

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

REVOKE ALL ON FUNCTION public.get_group_pix(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_group_pix(uuid, uuid) TO authenticated;
