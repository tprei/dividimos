SET lock_timeout = '5s';

CREATE FUNCTION public.ledger_event_envelope_json(p_event_id bigint) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'id', ev.id, 'groupId', ev.group_id, 'actorId', ev.actor_id, 'kind', ev.kind,
    'expenseId', ev.ledger_expense_id, 'settlementId', ev.ledger_settlement_id,
    'subjectUserId', ev.subject_user_id, 'payload', ev.payload, 'createdAt', ev.created_at,
    'actor', public.ledger_user_profile_json(ev.actor_id),
    'ledgerPosition', CASE WHEN ev.ledger_seq IS NOT NULL THEN jsonb_build_object(
      'seq', ev.ledger_seq,
      'versionNo', (
        SELECT v.version_no FROM public.ledger_expense_versions v
        WHERE v.group_id = ev.group_id AND v.seq = ev.ledger_seq
      )
    ) END
  )
  FROM public.group_events ev
  WHERE ev.id = p_event_id
$$;

REVOKE ALL ON FUNCTION public.ledger_event_envelope_json(bigint) FROM PUBLIC, anon, authenticated;

-- supersedes: public.ledger_event_json introduced 20260914000800
DROP FUNCTION public.ledger_event_json(bigint);

ALTER FUNCTION public.ledger_event_envelope_json(bigint) RENAME TO ledger_event_json;

CREATE OR REPLACE FUNCTION public.get_ledger_activity(p_before_id bigint, p_limit integer DEFAULT 50) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(public.ledger_event_json(page.id) ORDER BY page.id DESC)
    FROM (
      SELECT ev.id
      FROM public.group_events ev
      WHERE (p_before_id IS NULL OR ev.id < p_before_id)
        AND ev.kind <> 'assignment_room_opened'
        AND ev.group_id IN (
          SELECT gm.group_id FROM public.group_members gm
          WHERE gm.user_id = v_viewer AND gm.status = 'accepted'
        )
      ORDER BY ev.id DESC
      LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200))
    ) page
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.get_ledger_activity(bigint, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_ledger_activity(bigint, integer) TO authenticated;
