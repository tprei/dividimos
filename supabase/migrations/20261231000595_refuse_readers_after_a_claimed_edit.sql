-- Whoever claimed a guest will be on that guest's bills like a member listed from the start. Apps that ask for an older
-- fact version only know the accounts a bill lists. They refuse an edit, deletion or restore by whoever claimed a guest
-- of the version before it, and a version that lists that person by account after they left the group. They keep the
-- older amounts, and their next edit would bring those back, so such a group is closed to them too.

CREATE OR REPLACE FUNCTION public.get_ledger_since(p_group_id uuid, p_after_seq bigint, p_limit integer, p_fact_version smallint) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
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

  IF p_group_id IS NULL OR p_after_seq IS NULL OR p_after_seq < 0
     OR p_fact_version IS NULL OR p_fact_version NOT IN (1, 2, 3) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM public.assert_member_or_invited(p_group_id, v_actor);
  IF p_fact_version < 3 AND EXISTS (
    SELECT 1
    FROM public.ledger_expense_versions v
    JOIN public.ledger_guests g ON g.id = ANY (v.guest_ids)
    WHERE v.group_id = p_group_id AND cardinality(v.guest_ids) > 0 AND (g.created_in_expense_id <> v.expense_id OR EXISTS (
      SELECT 1
      FROM public.ledger_expense_versions n
      JOIN public.ledger_expenses e ON e.id = n.expense_id
      WHERE n.expense_id = v.expense_id AND n.version_no = v.version_no + 1 AND n.seq > g.claimed_seq
        AND NOT (g.claimed_by = ANY (v.participant_user_ids))
        AND ((n.author_id = g.claimed_by AND e.creator_id <> g.claimed_by)
          OR (g.claimed_by = ANY (n.participant_user_ids) AND 'departed' = (
            SELECT m.change FROM public.ledger_membership_facts m
            WHERE m.group_id = v.group_id AND m.user_id = g.claimed_by AND m.seq < n.seq
            ORDER BY m.seq DESC LIMIT 1
          )))
    ))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unsupported_schema';
  END IF;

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
           ) || CASE WHEN p_fact_version >= 2 THEN jsonb_build_object(
             'bill', CASE WHEN s.bill_ct IS NOT NULL THEN jsonb_build_object(
               'ct', '\x' || encode(s.bill_ct, 'hex'),
               'signature', '\x' || encode(s.bill_signature, 'hex')
             ) END
           ) ELSE '{}'::jsonb END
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

ALTER FUNCTION public.get_ledger_since(uuid, bigint, integer, smallint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_ledger_since(uuid, bigint, integer, smallint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_ledger_since(uuid, bigint, integer, smallint) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_ledger_since(uuid, bigint, integer, smallint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ledger_since(uuid, bigint, integer, smallint) TO service_role;

CREATE OR REPLACE FUNCTION public.get_ledger_portfolio_since(p_known jsonb, p_fact_limit integer, p_chat_version smallint, p_fact_version smallint)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $_$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_count integer;
BEGIN
  IF p_chat_version IS DISTINCT FROM 1
     OR p_fact_version IS NULL OR p_fact_version NOT IN (1, 2, 3)
     OR p_fact_limit IS NULL OR p_fact_limit < 1 OR p_fact_limit > 500
     OR jsonb_typeof(p_known) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  v_count := jsonb_array_length(p_known);
  IF v_count > 1000 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_known) AS k(v)
    WHERE COALESCE(CASE WHEN jsonb_typeof(v) <> 'object' THEN true ELSE
      NOT (v ? 'groupId' AND v ? 'afterSeq' AND v ? 'digest')
      OR v - 'groupId' - 'afterSeq' - 'digest' <> '{}'::jsonb
      OR jsonb_typeof(v -> 'groupId') <> 'string'
      OR v ->> 'groupId' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      OR jsonb_typeof(v -> 'afterSeq') <> 'number'
      OR v ->> 'afterSeq' !~ '^(0|[1-9][0-9]{0,14})$'
      OR jsonb_typeof(v -> 'digest') NOT IN ('string', 'null')
      OR (jsonb_typeof(v -> 'digest') = 'string' AND v ->> 'digest' !~ '^[0-9a-f]{32}$')
    END, true)
  ) OR (SELECT count(DISTINCT v ->> 'groupId') FROM jsonb_array_elements(p_known) AS k(v)) <> v_count THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  RETURN jsonb_build_object('groups', COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object('groupId', s.group_id, 'digest', s.digest, 'currentEpoch', s.current_epoch)
      || CASE
        WHEN s.known IS NULL
          OR (s.known ->> 'digest' = s.digest AND (s.known ->> 'afterSeq')::bigint = s.ledger_version)
        THEN jsonb_build_object('metadata', 'null'::jsonb, 'ledger', 'null'::jsonb, 'contents', 'null'::jsonb)
        ELSE jsonb_build_object(
          'metadata', s.meta,
          'ledger', public.get_ledger_since(s.group_id, (s.known ->> 'afterSeq')::bigint, p_fact_limit, p_fact_version),
          'contents', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'expenseId', h.expense_id, 'versionNo', h.version_no, 'epoch', h.epoch,
              'contentCt', '\x' || encode(h.content_ct, 'hex'), 'createdAt', h.created_at
            ) ORDER BY h.seq DESC)
            FROM (
              SELECT latest.expense_id, latest.version_no, latest.epoch, latest.content_ct, latest.created_at, latest.seq
              FROM (
                SELECT DISTINCT ON (v.expense_id) v.expense_id, v.version_no, v.epoch, v.content_ct, v.created_at, v.seq
                FROM public.ledger_expense_versions v
                WHERE v.group_id = s.group_id AND v.seq > (s.known ->> 'afterSeq')::bigint
                ORDER BY v.expense_id, v.version_no DESC
              ) latest
              ORDER BY latest.seq DESC
              LIMIT 20
            ) h
          ), '[]'::jsonb)
        )
      END
      ORDER BY s.group_id)
    FROM (
      SELECT gm.group_id, g.current_epoch, g.ledger_version, m.meta, md5(m.meta::text) AS digest, k.v AS known
      FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id
      CROSS JOIN LATERAL public.ledger_group_metadata_json(gm.group_id, v_viewer, p_chat_version) AS m(meta)
      LEFT JOIN jsonb_array_elements(p_known) AS k(v) ON (k.v ->> 'groupId')::uuid = gm.group_id
      -- An app reads a group that is missing here by itself, and get_ledger_since tells it why it can't.
      WHERE gm.user_id = v_viewer AND gm.status = 'accepted'
        AND (p_fact_version >= 3 OR NOT EXISTS (
          SELECT 1
          FROM public.ledger_expense_versions v
          JOIN public.ledger_guests guest ON guest.id = ANY (v.guest_ids)
          WHERE v.group_id = gm.group_id AND cardinality(v.guest_ids) > 0 AND (guest.created_in_expense_id <> v.expense_id OR EXISTS (
            SELECT 1
            FROM public.ledger_expense_versions n
            JOIN public.ledger_expenses e ON e.id = n.expense_id
            WHERE n.expense_id = v.expense_id AND n.version_no = v.version_no + 1 AND n.seq > guest.claimed_seq
              AND NOT (guest.claimed_by = ANY (v.participant_user_ids))
              AND ((n.author_id = guest.claimed_by AND e.creator_id <> guest.claimed_by)
                OR (guest.claimed_by = ANY (n.participant_user_ids) AND 'departed' = (
                  SELECT m.change FROM public.ledger_membership_facts m
                  WHERE m.group_id = v.group_id AND m.user_id = guest.claimed_by AND m.seq < n.seq
                  ORDER BY m.seq DESC LIMIT 1
                )))
          ))
        ))
    ) s
  ), '[]'::jsonb));
END;
$_$;

ALTER FUNCTION public.get_ledger_portfolio_since(jsonb, integer, smallint, smallint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_ledger_portfolio_since(jsonb, integer, smallint, smallint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_ledger_portfolio_since(jsonb, integer, smallint, smallint) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_ledger_portfolio_since(jsonb, integer, smallint, smallint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ledger_portfolio_since(jsonb, integer, smallint, smallint) TO service_role;
