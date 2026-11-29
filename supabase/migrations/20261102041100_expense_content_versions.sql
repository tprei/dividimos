CREATE FUNCTION public.get_ledger_expense_context(p_expense_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_group_id uuid;
BEGIN
  SELECT e.group_id INTO v_group_id FROM public.ledger_expenses e WHERE e.id = p_expense_id;
  PERFORM public.assert_member(v_group_id, v_viewer);
  RETURN jsonb_build_object('groupId', v_group_id, 'assignmentRoom', NULL, 'claimLinks', '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.get_ledger_expense_context(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ledger_expense_context(uuid) TO authenticated;

CREATE FUNCTION public.get_ledger_settlement_group(p_settlement_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_group_id uuid;
BEGIN
  SELECT s.group_id INTO v_group_id FROM public.ledger_settlements s WHERE s.id = p_settlement_id;
  PERFORM public.assert_member(v_group_id, v_viewer);
  RETURN jsonb_build_object('groupId', v_group_id);
END;
$$;
REVOKE ALL ON FUNCTION public.get_ledger_settlement_group(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ledger_settlement_group(uuid) TO authenticated;

CREATE FUNCTION public.get_expense_content_versions(p_group_id uuid, p_versions jsonb) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_count integer;
  v_matches integer;
  v_rows jsonb;
BEGIN
  PERFORM public.assert_member(p_group_id, v_viewer);
  IF jsonb_typeof(p_versions) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_count := jsonb_array_length(p_versions);
  IF v_count > 50 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_versions) AS r(v)
    WHERE CASE WHEN jsonb_typeof(v) <> 'object' THEN true ELSE
      v - 'expenseId' - 'versionNo' <> '{}'::jsonb
      OR jsonb_typeof(v -> 'expenseId') IS DISTINCT FROM 'string'
      OR v ->> 'expenseId' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      OR jsonb_typeof(v -> 'versionNo') IS DISTINCT FROM 'number'
      OR v ->> 'versionNo' !~ '^[1-9][0-9]{0,9}$'
      OR (length(v ->> 'versionNo') = 10 AND (v ->> 'versionNo') COLLATE "C" > '2147483647')
    END
  ) OR (SELECT count(DISTINCT v) FROM jsonb_array_elements(p_versions) AS r(v)) <> v_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT count(*)::integer, COALESCE(jsonb_agg(jsonb_build_object(
    'expenseId', v.expense_id, 'versionNo', v.version_no, 'epoch', v.epoch,
    'contentCt', '\x' || encode(v.content_ct, 'hex'), 'createdAt', v.created_at
  ) ORDER BY r.ordinality), '[]'::jsonb)
  INTO v_matches, v_rows
  FROM jsonb_array_elements(p_versions) WITH ORDINALITY AS r(tuple, ordinality)
  JOIN public.ledger_expense_versions v
    ON v.expense_id = (r.tuple ->> 'expenseId')::uuid
    AND v.version_no = (r.tuple ->> 'versionNo')::integer
    AND v.group_id = p_group_id;
  IF v_matches <> v_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
  RETURN v_rows;
END;
$$;
REVOKE ALL ON FUNCTION public.get_expense_content_versions(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_expense_content_versions(uuid, jsonb) TO authenticated;
