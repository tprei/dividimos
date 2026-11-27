-- supersedes: public.send_nudge(p_group_id uuid, p_user_id uuid) introduced 20260928130100
-- A nudge is pure outreach: no debtor check and no amount payload, because who
-- owes whom is client advice. Only membership, cooldown, and contact rules gate it.
CREATE OR REPLACE FUNCTION public.send_nudge(
  p_group_id uuid,
  p_user_id uuid
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_ledger_version bigint;
  v_event_id bigint;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  IF NOT public.is_member(p_group_id, p_user_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'counterparty_not_member';
  END IF;

  -- A delivered nudge holds the 24 hour cooldown; an undelivered one only
  -- holds the 5 minute in-flight window.
  IF EXISTS (
    SELECT 1 FROM public.group_events ge
    WHERE ge.group_id = p_group_id
      AND ge.kind = 'nudge'
      AND ge.actor_id = v_actor
      AND ge.subject_user_id = p_user_id
      AND ge.created_at > now() - interval '24 hours'
      AND (ge.notified_at IS NOT NULL OR ge.created_at > now() - interval '5 minutes')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'nudge_cooldown';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, p_user_id);

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  v_event_id := public.emit_event(
    p_group_id,
    'nudge',
    v_actor,
    p_subject_user_id => p_user_id
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.send_nudge(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_nudge(uuid, uuid) TO authenticated;
