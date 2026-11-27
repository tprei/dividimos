-- supersedes: public.append_settlement_void(uuid, integer, bytea) introduced 20261102041200
CREATE OR REPLACE FUNCTION public.append_settlement_void(
  p_settlement_id uuid,
  p_author_generation integer,
  p_signature bytea
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_group_id uuid;
  v_settlement public.ledger_settlements;
  v_seq bigint;
  v_event_id bigint;
  v_subject_user_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_author_generation IS NULL OR p_signature IS NULL
     OR octet_length(p_signature) <> 64 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT group_id INTO v_group_id FROM public.ledger_settlements WHERE id = p_settlement_id;
  IF v_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_not_found';
  END IF;

  PERFORM public.lock_group(v_group_id);
  PERFORM public.assert_member(v_group_id, v_actor);

  SELECT * INTO v_settlement FROM public.ledger_settlements WHERE id = p_settlement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_not_found';
  END IF;

  IF NOT (
    (v_settlement.from_kind = 'user' AND v_settlement.from_id = v_actor)
    OR v_settlement.to_user_id = v_actor
    OR (v_settlement.from_kind = 'guest' AND EXISTS (
      SELECT 1 FROM public.ledger_guests g
      WHERE g.id = v_settlement.from_id AND g.claimed_by = v_actor
    ))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_party';
  END IF;

  IF v_settlement.void_seq IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'settlement_voided';
  END IF;

  -- A closed DM keeps its facts replayable; only new writes stop here.
  PERFORM public.assert_dm_open(v_group_id);

  IF EXISTS (
    SELECT 1 FROM public.groups WHERE id = v_group_id AND rotation_required_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_author_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  v_seq := public.next_ledger_seq(v_group_id);

  UPDATE public.ledger_settlements
  SET void_seq = v_seq,
      void_author_id = v_actor,
      void_author_generation = p_author_generation,
      void_signature = p_signature,
      voided_at = now()
  WHERE id = p_settlement_id;

  v_subject_user_id := CASE
    WHEN v_settlement.from_kind = 'user' AND v_settlement.from_id <> v_actor THEN v_settlement.from_id
    ELSE NULL
  END;

  INSERT INTO public.group_events (group_id, actor_id, kind, ledger_settlement_id, ledger_seq, subject_user_id, payload)
  VALUES (v_group_id, v_actor, 'settlement_voided', p_settlement_id, v_seq, v_subject_user_id, '{}'::jsonb)
  RETURNING id INTO v_event_id;

  PERFORM public.broadcast_group(v_group_id, v_seq, v_event_id);

  RETURN jsonb_build_object(
    'ledgerVersion', v_seq,
    'eventId', v_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.append_settlement_void(uuid, integer, bytea)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_settlement_void(uuid, integer, bytea)
  TO authenticated, service_role;
