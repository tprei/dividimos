CREATE FUNCTION public.get_assignment_room_initial_bill(p_room_id uuid) RETURNS text
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_group_id uuid;
  v_bill bytea;
BEGIN
  SELECT v.group_id, v.room_bill_ct INTO v_group_id, v_bill
  FROM public.assignment_rooms r
  JOIN public.ledger_expense_versions v
    ON v.expense_id = r.ledger_expense_id AND v.version_no = 1
  WHERE r.id = p_room_id AND r.host_user_id = v_actor;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  PERFORM public.assert_member(v_group_id, v_actor);
  RETURN '\x' || encode(v_bill, 'hex');
END;
$$;

REVOKE ALL ON FUNCTION public.get_assignment_room_initial_bill(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_assignment_room_initial_bill(uuid) TO authenticated;
