-- supersedes: public.delete_group(p_group_id uuid) introduced 20260914001000
-- The irreversible shared-history latch is the only server refusal. It is set
-- from explicit sharing evidence, so current membership and balances cannot
-- measure it, and unshared solo deletion stays available.
CREATE OR REPLACE FUNCTION public.delete_group(p_group_id uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_creator_id uuid;
  v_shared_at timestamptz;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);

  SELECT creator_id INTO v_creator_id FROM public.groups WHERE id = p_group_id;
  IF v_creator_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_creator';
  END IF;

  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT financial_history_shared_at INTO v_shared_at FROM public.groups WHERE id = p_group_id;
  IF v_shared_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_has_history';
  END IF;

  DELETE FROM public.groups WHERE id = p_group_id;

  RETURN jsonb_build_object('groupId', p_group_id);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_group(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_group(uuid) TO authenticated;
