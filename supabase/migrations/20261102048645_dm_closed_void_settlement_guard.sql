-- supersedes: public.void_settlement(uuid) introduced 20260914001300

CREATE OR REPLACE FUNCTION public.void_settlement(p_settlement_id uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_s RECORD;
  v_ledger_version bigint;
  v_event_id bigint;
  v_other_party uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_settlement_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_not_found';
  END IF;

  SELECT * INTO v_s FROM public.settlements WHERE id = p_settlement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_not_found';
  END IF;

  PERFORM public.lock_group(v_s.group_id);

  SELECT * INTO v_s FROM public.settlements WHERE id = p_settlement_id FOR UPDATE;

  IF v_actor <> v_s.from_user_id AND v_actor <> v_s.to_user_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_party';
  END IF;

  PERFORM public.assert_member(v_s.group_id, v_actor);

  v_other_party := CASE WHEN v_actor = v_s.from_user_id THEN v_s.to_user_id ELSE v_s.from_user_id END;

  IF v_s.status = 'voided' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_voided';
  END IF;

  -- A closed DM keeps its facts replayable; only new writes stop here.
  PERFORM public.assert_dm_open(v_s.group_id);
  UPDATE public.settlements
  SET status = 'voided', voided_at = now(), voided_by = v_actor
  WHERE id = p_settlement_id;

  v_ledger_version := public.recompute_group_balances(v_s.group_id);

  v_event_id := public.emit_event(
    v_s.group_id,
    'settlement_voided',
    v_actor,
    p_settlement_id => p_settlement_id,
    p_subject_user_id => v_other_party,
    p_payload => jsonb_build_object(
      'amountCents', v_s.amount_cents,
      'fromUserId', v_s.from_user_id,
      'toUserId', v_s.to_user_id
    )
  );

  PERFORM public.broadcast_group(v_s.group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'settlementId', p_settlement_id,
    'groupId', v_s.group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.void_settlement(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_settlement(uuid) TO authenticated;
