SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.get_expense_history(p_expense_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_group_id uuid;
BEGIN
  v_actor := public.current_user_id();

  SELECT group_id INTO v_group_id FROM public.ledger_expenses WHERE id = p_expense_id;
  IF v_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
  PERFORM public.assert_member_or_invited(v_group_id, v_actor);

  RETURN (
    SELECT COALESCE(jsonb_agg(page.row ORDER BY page.version_no), '[]'::jsonb)
    FROM (
      SELECT jsonb_build_object(
               'expenseId', v.expense_id,
               'groupId', v.group_id,
               'seq', v.seq,
               'versionNo', v.version_no,
               'authorId', v.author_id,
               'authorGeneration', v.author_generation,
               'epoch', v.epoch,
               'schemaVersion', v.schema_version,
               'lifecycle', v.lifecycle::text,
               'participantUserIds', to_jsonb(v.participant_user_ids),
               'guestIds', to_jsonb(v.guest_ids),
               'moneyCt', '\x' || encode(v.money_ct, 'hex'),
               'contentCt', '\x' || encode(v.content_ct, 'hex'),
               'contentHash', '\x' || encode(v.content_hash, 'hex'),
               'prevHash', '\x' || encode(v.prev_hash, 'hex'),
               'signature', '\x' || encode(v.signature, 'hex'),
               'createdAt', v.created_at
             ) AS row,
             v.version_no
      FROM public.ledger_expense_versions v
      WHERE v.expense_id = p_expense_id
    ) page
  );
END;
$$;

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

CREATE OR REPLACE FUNCTION public.get_ledger_since(
  p_group_id uuid,
  p_after_seq bigint,
  p_limit integer DEFAULT 500
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_limit integer;
  v_last_seq bigint;
  v_facts jsonb;
  v_has_more boolean := false;
  v_ledger_version bigint;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_after_seq IS NULL OR p_after_seq < 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  v_limit := COALESCE(p_limit, 500);
  IF v_limit < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_limit := least(v_limit, 500);

  WITH all_facts AS (
    SELECT v.seq AS fact_seq,
           jsonb_build_object(
             'kind', 'expense_version',
             'seq', v.seq,
             'groupId', v.group_id,
             'expenseId', v.expense_id,
             'versionNo', v.version_no,
             'authorId', v.author_id,
             'authorGeneration', v.author_generation,
             'epoch', v.epoch,
             'schemaVersion', v.schema_version,
             'lifecycle', v.lifecycle::text,
             'participantUserIds', to_jsonb(v.participant_user_ids),
             'guestIds', to_jsonb(v.guest_ids),
             'moneyCt', '\x' || encode(v.money_ct, 'hex'),
             'contentHash', '\x' || encode(v.content_hash, 'hex'),
             'prevHash', '\x' || encode(v.prev_hash, 'hex'),
             'signature', '\x' || encode(v.signature, 'hex'),
             'createdAt', v.created_at
           ) AS fact
    FROM public.ledger_expense_versions v
    WHERE v.group_id = p_group_id AND v.seq > p_after_seq
    UNION ALL
    SELECT s.seq,
           jsonb_build_object(
             'kind', 'settlement',
             'seq', s.seq,
             'groupId', s.group_id,
             'settlementId', s.id,
             'operationId', s.operation_id,
             'fromKind', s.from_kind::text,
             'fromId', s.from_id,
             'toUserId', s.to_user_id,
             'authorId', s.author_id,
             'authorGeneration', s.author_generation,
             'epoch', s.epoch,
             'schemaVersion', s.schema_version,
             'moneyCt', '\x' || encode(s.money_ct, 'hex'),
             'signature', '\x' || encode(s.signature, 'hex'),
             'allowOverpay', s.allow_overpay,
             'createdAt', s.created_at
           )
    FROM public.ledger_settlements s
    WHERE s.group_id = p_group_id AND s.seq > p_after_seq
    UNION ALL
    SELECT s.void_seq,
           jsonb_build_object(
             'kind', 'settlement_void',
             'seq', s.void_seq,
             'groupId', s.group_id,
             'settlementId', s.id,
             'authorId', s.void_author_id,
             'authorGeneration', s.void_author_generation,
             'signature', '\x' || encode(s.void_signature, 'hex'),
             'createdAt', s.voided_at
           )
    FROM public.ledger_settlements s
    WHERE s.group_id = p_group_id AND s.void_seq IS NOT NULL AND s.void_seq > p_after_seq
    UNION ALL
    SELECT m.seq,
           jsonb_build_object(
             'kind', 'membership',
             'seq', m.seq,
             'groupId', m.group_id,
             'userId', m.user_id,
             'change', m.change,
             'createdAt', m.created_at
           )
    FROM public.ledger_membership_facts m
    WHERE m.group_id = p_group_id AND m.seq > p_after_seq
    UNION ALL
    SELECT g.claimed_seq,
           jsonb_build_object(
             'kind', 'guest_claim',
             'seq', g.claimed_seq,
             'groupId', g.group_id,
             'guestId', g.id,
             'userId', g.claimed_by,
             'createdAt', g.claimed_at
           )
    FROM public.ledger_guests g
    WHERE g.group_id = p_group_id
      AND g.claimed_by IS NOT NULL AND g.claimed_seq IS NOT NULL AND g.claimed_seq > p_after_seq
  )
  SELECT COALESCE(jsonb_agg(fact ORDER BY fact_seq), '[]'::jsonb), max(fact_seq)
  INTO v_facts, v_last_seq
  FROM (SELECT fact, fact_seq FROM all_facts ORDER BY fact_seq LIMIT v_limit) page;

  IF v_last_seq IS NOT NULL THEN
    v_has_more :=
       EXISTS (SELECT 1 FROM public.ledger_expense_versions x WHERE x.group_id = p_group_id AND x.seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_settlements x WHERE x.group_id = p_group_id AND x.seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_settlements x WHERE x.group_id = p_group_id AND x.void_seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_membership_facts x WHERE x.group_id = p_group_id AND x.seq > v_last_seq)
    OR EXISTS (SELECT 1 FROM public.ledger_guests x WHERE x.group_id = p_group_id AND x.claimed_seq > v_last_seq);
  END IF;

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  RETURN jsonb_build_object('facts', v_facts, 'ledgerVersion', v_ledger_version, 'hasMore', v_has_more);
END;
$$;

REVOKE ALL ON FUNCTION public.get_ledger_since(uuid, bigint, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_ledger_since(uuid, bigint, integer)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_expense_contents(uuid, timestamptz, uuid, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_expense_contents(uuid, timestamptz, uuid, integer)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_my_expense_contents(timestamptz, uuid, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_my_expense_contents(timestamptz, uuid, integer)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_expense_history(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_expense_history(uuid)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_ledger_since(uuid, bigint, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_ledger_since(uuid, bigint, integer)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_expense_history(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_expense_history(uuid)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_expense_contents(uuid, timestamptz, uuid, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_expense_contents(uuid, timestamptz, uuid, integer)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_my_expense_contents(timestamptz, uuid, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_my_expense_contents(timestamptz, uuid, integer)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_ledger_since(uuid, bigint, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_ledger_since(uuid, bigint, integer) TO authenticated, service_role;
