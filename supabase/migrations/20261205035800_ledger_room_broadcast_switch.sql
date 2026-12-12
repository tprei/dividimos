SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.broadcast_group(
  p_group_id uuid,
  p_ledger_version bigint,
  p_event_id bigint
) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_room_id uuid;
BEGIN
  PERFORM realtime.send(
    jsonb_build_object(
      'group_id', p_group_id,
      'ledger_version', p_ledger_version,
      'event_id', p_event_id
    ),
    'ledger',
    'group:' || p_group_id::text,
    true
  );

  SELECT r.id INTO v_room_id
  FROM public.group_events e
  JOIN public.assignment_rooms r
    ON r.ledger_expense_id = e.ledger_expense_id
   AND r.status = 'finalized'
  WHERE e.id = p_event_id
    AND e.group_id = p_group_id
    AND e.kind = 'guest_claimed'
  FOR UPDATE OF r;

  IF v_room_id IS NOT NULL THEN
    UPDATE public.assignment_rooms
    SET revision = revision + 1
    WHERE id = v_room_id;
    PERFORM public.broadcast_assignment_room(v_room_id);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.broadcast_group(uuid, bigint, bigint)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.broadcast_group(uuid, bigint, bigint)
  TO service_role;
