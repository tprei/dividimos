-- supersedes: public.archive_group(p_group_id uuid) introduced 20260926180200
-- Archive is a per-view flag of the caller's own membership: it is never
-- computed from balances, and only the member's own unarchive call clears it.
CREATE OR REPLACE FUNCTION public.archive_group(p_group_id uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_archived_at timestamptz;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  UPDATE public.group_members
  SET archived_at = COALESCE(archived_at, now())
  WHERE group_id = p_group_id AND user_id = v_actor
  RETURNING archived_at INTO v_archived_at;

  PERFORM public.broadcast_user(v_actor, p_group_id);

  RETURN jsonb_build_object('groupId', p_group_id, 'archivedAt', to_jsonb(v_archived_at));
END;
$$;

REVOKE ALL ON FUNCTION public.archive_group(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_group(uuid) TO authenticated;
