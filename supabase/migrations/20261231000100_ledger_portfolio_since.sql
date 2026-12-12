-- One read for the conversations list and the post-bootstrap sync: every group the caller has accepted, each with a
-- digest of its sealed metadata, and for the groups the caller's cursor or digest says moved, the same metadata,
-- fact page and newest content heads the per-group reads already serve to this caller.
CREATE FUNCTION public.get_ledger_portfolio_since(p_known jsonb, p_fact_limit integer, p_chat_version smallint)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $_$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_count integer;
BEGIN
  IF p_chat_version IS DISTINCT FROM 1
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
          'ledger', public.get_ledger_since(s.group_id, (s.known ->> 'afterSeq')::bigint, p_fact_limit),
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
      WHERE gm.user_id = v_viewer AND gm.status = 'accepted'
    ) s
  ), '[]'::jsonb));
END;
$_$;

ALTER FUNCTION public.get_ledger_portfolio_since(jsonb, integer, smallint) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_ledger_portfolio_since(jsonb, integer, smallint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_ledger_portfolio_since(jsonb, integer, smallint) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_ledger_portfolio_since(jsonb, integer, smallint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_ledger_portfolio_since(jsonb, integer, smallint) TO service_role;
