-- Complete redefinition: the room marker now comes from the room's linked
-- ledger expense instead of the constant null, so the expense detail can name
-- the finalized room without reading money or content.
CREATE OR REPLACE FUNCTION public.get_ledger_expense_context(p_expense_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_group_id uuid;
  v_claim_links jsonb;
  v_assignment_room jsonb;
BEGIN
  SELECT e.group_id INTO v_group_id FROM public.ledger_expenses e WHERE e.id = p_expense_id;
  PERFORM public.assert_member(v_group_id, v_viewer);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('guestId', g.id, 'generation', t.generation) ORDER BY g.id), '[]'::jsonb)
  INTO v_claim_links
  FROM public.ledger_expenses e
  JOIN public.ledger_expense_versions v ON v.expense_id = e.id AND v.version_no = e.current_version_no
    AND v.group_id = e.group_id AND v.lifecycle = 'active'
  JOIN public.ledger_guests g ON g.id = ANY (v.guest_ids) AND g.created_in_expense_id = e.id
    AND g.group_id = e.group_id AND g.claimed_by IS NULL
  JOIN public.groups grp ON grp.id = e.group_id AND grp.rotation_required_at IS NULL
  JOIN guest_credentials.ledger_claim_tokens t ON t.guest_id = g.id AND t.expense_version_no = v.version_no
    AND t.keyring_epoch = grp.current_epoch AND t.revoked_at IS NULL AND t.sealed_keyring IS NOT NULL
    AND t.expires_at > statement_timestamp()
  JOIN public.group_members gm ON gm.group_id = grp.id AND gm.user_id = t.created_by AND gm.status = 'accepted'
  WHERE e.id = p_expense_id AND e.status = 'active';
  SELECT jsonb_build_object('id', r.id, 'hostUserId', r.host_user_id)
  INTO v_assignment_room
  FROM public.assignment_rooms r
  WHERE r.ledger_expense_id = p_expense_id;
  RETURN jsonb_build_object(
    'groupId', v_group_id, 'assignmentRoom', v_assignment_room, 'claimLinks', v_claim_links
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_ledger_expense_context(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ledger_expense_context(uuid) TO authenticated;
