-- supersedes: public.get_expense_contents(uuid, timestamptz, uuid, integer) introduced 20261102020600
CREATE OR REPLACE FUNCTION public.get_expense_contents(
  p_group_id uuid,
  p_before_created_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 30
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_limit integer;
  v_rows jsonb;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF (p_before_created_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  v_limit := COALESCE(p_limit, 30);
  IF v_limit < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_limit := least(v_limit, 30);

  SELECT COALESCE(jsonb_agg(page.row ORDER BY page.created_at DESC, page.expense_id DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT jsonb_build_object(
             'expenseId', e.id,
             'versionNo', v.version_no,
             'epoch', v.epoch,
             'contentCt', '\x' || encode(v.content_ct, 'hex'),
             'createdAt', e.created_at
           ) AS row,
           e.created_at,
           e.id AS expense_id
    FROM public.ledger_expenses e
    JOIN public.ledger_expense_versions v
      ON v.expense_id = e.id AND v.version_no = e.current_version_no
    WHERE e.group_id = p_group_id
      AND (p_before_created_at IS NULL OR (e.created_at, e.id) < (p_before_created_at, p_before_id))
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT v_limit
  ) page;

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.get_expense_contents(uuid, timestamptz, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_expense_contents(uuid, timestamptz, uuid, integer)
  TO authenticated, service_role;

-- supersedes: public.get_my_expense_contents(timestamptz, uuid, integer) introduced 20261102020600
CREATE OR REPLACE FUNCTION public.get_my_expense_contents(
  p_before_created_at timestamptz DEFAULT NULL,
  p_before_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 50
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_limit integer;
  v_rows jsonb;
BEGIN
  v_actor := public.current_user_id();

  IF (p_before_created_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_limit := COALESCE(p_limit, 50);
  IF v_limit < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_limit := least(v_limit, 50);

  SELECT COALESCE(jsonb_agg(page.row ORDER BY page.created_at DESC, page.expense_id DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT jsonb_build_object(
             'expenseId', e.id,
             'groupId', e.group_id,
             'versionNo', v.version_no,
             'epoch', v.epoch,
             'contentCt', '\x' || encode(v.content_ct, 'hex'),
             'createdAt', e.created_at
           ) AS row,
           e.created_at,
           e.id AS expense_id
    FROM public.ledger_expenses e
    JOIN public.ledger_expense_versions v
      ON v.expense_id = e.id AND v.version_no = e.current_version_no
    WHERE (e.creator_id = v_actor OR v_actor = ANY (v.participant_user_ids))
      AND EXISTS (
        SELECT 1 FROM public.group_members gm
        WHERE gm.group_id = e.group_id
          AND gm.user_id = v_actor
          AND gm.status IN ('invited', 'accepted')
      )
      AND (p_before_created_at IS NULL OR (e.created_at, e.id) < (p_before_created_at, p_before_id))
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT v_limit
  ) page;

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_expense_contents(timestamptz, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_expense_contents(timestamptz, uuid, integer)
  TO authenticated, service_role;
