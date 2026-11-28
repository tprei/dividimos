-- A group post names the own ciphertext it was sealed from. A reshare that raced a newer
-- own-key save on this or another device is refused, so no group serves a key its owner replaced.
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

REVOKE ALL ON FUNCTION public.put_group_pix(uuid, integer, bytea, bytea) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.put_group_pix(uuid, integer, bytea, bytea) TO authenticated;
