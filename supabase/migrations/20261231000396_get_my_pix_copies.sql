-- The copies of the caller's Pix key their groups can use now, so a device sends one only to the groups missing it.
-- A group waiting for a new epoch is left out, because sending it a copy is what moves the group to that epoch.
CREATE FUNCTION public.get_my_pix_copies() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor uuid := public.current_user_id();
BEGIN
  IF NOT public.increment_rate_limit('pix.generate-self', v_actor::text, 60, 60) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'pix_rate_limited';
  END IF;

  RETURN (
    SELECT COALESCE(
      jsonb_agg(jsonb_build_object('groupId', p.group_id, 'epoch', p.epoch, 'ct', p.ct) ORDER BY p.group_id),
      '[]'::jsonb
    )
    FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id AND g.rotation_required_at IS NULL
    JOIN public.group_member_pix p ON p.group_id = g.id AND p.user_id = gm.user_id AND p.epoch = g.current_epoch
    WHERE gm.user_id = v_actor AND gm.status = 'accepted'
  );
END;
$$;

ALTER FUNCTION public.get_my_pix_copies() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_my_pix_copies() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_pix_copies() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_pix_copies() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_pix_copies() TO service_role;
