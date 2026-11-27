-- supersedes: public.assignment_room_summary_json(uuid) introduced 20260927130000
CREATE OR REPLACE FUNCTION public.assignment_room_summary_json(p_room_id uuid)
RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'id', r.id,
    'groupId', CASE
      WHEN r.group_target->>'kind' = 'existing' THEN (r.group_target->>'groupId')::uuid
      ELSE NULL
    END,
    'status', r.status,
    'revision', r.revision,
    'title', r.header->>'title',
    'occurredOn', r.header->>'occurredOn',
    'totalCents', (
      SELECT COALESCE(sum(i.total_price_cents), 0)
        + floor((
          COALESCE(sum(i.total_price_cents), 0)::numeric
            * (r.header->>'serviceFeeBasisPoints')::integer
          + 5000
        ) / 10000)
        + (r.header->>'fixedFeeCents')::integer
      FROM public.assignment_room_items i
      WHERE i.room_id = r.id
    ),
    'host', public.ledger_user_profile_json(r.host_user_id),
    'createdAt', to_jsonb(r.created_at),
    'itemCount', (
      SELECT count(*) FROM public.assignment_room_items i WHERE i.room_id = r.id
    ),
    'ownedItemCount', (
      SELECT count(*)
      FROM public.assignment_room_items i
      WHERE i.room_id = r.id
        AND COALESCE((
          SELECT sum(c.ticks)
          FROM public.assignment_room_claims c
          JOIN public.assignment_room_participants p
            ON p.room_id = c.room_id AND p.id = c.participant_id
          WHERE c.room_id = i.room_id
            AND c.item_id = i.id
            AND p.removed_at IS NULL
        ), 0) = i.quantity_milliunits::bigint * 120
    ),
    'claimers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'participantId', p.id,
        'userId', p.user_id,
        'name', p.display_name,
        'avatarUrl', u.avatar_url
      ) ORDER BY p.ordinal)
      FROM public.assignment_room_participants p
      LEFT JOIN public.users u ON u.id = p.user_id
      WHERE p.room_id = r.id
        AND p.removed_at IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.assignment_room_claims c
          WHERE c.room_id = r.id
            AND c.participant_id = p.id
        )
    ), '[]'::jsonb),
    'expenseId', COALESCE(r.ledger_expense_id, r.expense_id)
  )
  FROM public.assignment_rooms r
  WHERE r.id = p_room_id
$$;

REVOKE ALL ON FUNCTION public.assignment_room_summary_json(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assignment_room_summary_json(uuid)
  TO service_role;
