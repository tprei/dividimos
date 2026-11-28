SET lock_timeout = '5s';

BEGIN;

LOCK TABLE public.expenses, public.expense_versions, public.settlements, public.guests, public.group_balances, guest_credentials.claim_tokens, public.assignment_rooms, public.group_events, public.users IN ACCESS EXCLUSIVE MODE;
SELECT public.assert_financial_retirement_empty();

CREATE OR REPLACE FUNCTION public.assignment_room_view(
  p_room_id uuid,
  p_self_participant_id uuid,
  p_host boolean
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, guest_credentials, pg_temp
AS $$
DECLARE
  v_room public.assignment_rooms%ROWTYPE;
  v_snapshot jsonb;
  v_view jsonb;
  v_subtotal bigint;
  v_total bigint;
BEGIN
  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;

  SELECT COALESCE(sum(total_price_cents), 0) INTO v_subtotal
  FROM public.assignment_room_items WHERE room_id = p_room_id;
  v_total := v_subtotal
    + floor((v_subtotal::numeric * (v_room.header->>'serviceFeeBasisPoints')::integer + 5000) / 10000)
    + (v_room.header->>'fixedFeeCents')::integer;

  v_snapshot := jsonb_build_object(
    'id', v_room.id,
    'revision', v_room.revision,
    'status', v_room.status,
    'title', v_room.header->>'title',
    'occurredOn', v_room.header->>'occurredOn',
    'serviceFeeBasisPoints', (v_room.header->>'serviceFeeBasisPoints')::integer,
    'fixedFeeCents', (v_room.header->>'fixedFeeCents')::integer,
    'totalCents', v_total,
    'selfParticipantId', p_self_participant_id,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id,
        'ordinal', i.ordinal,
        'revision', i.revision,
        'description', i.description,
        'quantityMilliunits', i.quantity_milliunits,
        'unitPriceCents', i.unit_price_cents,
        'totalPriceCents', i.total_price_cents
      ) || CASE WHEN i.icon IS NULL
            THEN '{}'::jsonb
            ELSE jsonb_build_object('icon', i.icon)
          END
      ORDER BY i.ordinal)
      FROM public.assignment_room_items i WHERE i.room_id = p_room_id
    ), '[]'::jsonb),
    'participants', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'ordinal', p.ordinal,
        'displayName', p.display_name,
        'avatarUrl', u.avatar_url,
        'isGuest', p.user_id IS NULL OR (p_host AND EXISTS (
          SELECT 1 FROM public.user_blocks b
          WHERE (b.blocker_id = p.user_id AND b.blocked_id = v_room.host_user_id)
             OR (b.blocker_id = v_room.host_user_id AND b.blocked_id = p.user_id)
        )),
        'removed', p.removed_at IS NOT NULL
      ) ORDER BY p.ordinal)
      FROM public.assignment_room_participants p
      LEFT JOIN public.users u ON u.id = p.user_id
      WHERE p.room_id = p_room_id
    ), '[]'::jsonb),
    'claims', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'itemId', c.item_id,
        'participantId', c.participant_id,
        'ticks', c.ticks
      ) ORDER BY i.ordinal, p.ordinal)
      FROM public.assignment_room_claims c
      JOIN public.assignment_room_items i ON i.room_id = c.room_id AND i.id = c.item_id
      JOIN public.assignment_room_participants p ON p.room_id = c.room_id AND p.id = c.participant_id
      WHERE c.room_id = p_room_id
    ), '[]'::jsonb),
    'topic', (SELECT a.broadcast_topic FROM guest_credentials.assignment_room_access a WHERE a.room_id = p_room_id)
  );

  IF NOT p_host THEN
    RETURN jsonb_build_object('role', 'participant', 'room', v_snapshot);
  END IF;

  v_view := jsonb_build_object(
    'role', 'host',
    'room', v_snapshot,
    'groupTarget', v_room.group_target,
    'participantRefs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'participantId', p.id,
        'ref', CASE WHEN p.user_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.user_blocks b
            WHERE (b.blocker_id = p.user_id AND b.blocked_id = v_room.host_user_id)
               OR (b.blocker_id = v_room.host_user_id AND b.blocked_id = p.user_id)
          )
          THEN jsonb_build_object('kind', 'user', 'userId', p.user_id)
          ELSE jsonb_build_object('kind', 'guest', 'guestId', NULL, 'displayName', p.display_name)
        END
      ) ORDER BY p.ordinal)
      FROM public.assignment_room_participants p
      WHERE p.room_id = p_room_id
    ), '[]'::jsonb)
  );
  RETURN v_view;
END;
$$;

REVOKE ALL ON FUNCTION public.assignment_room_view(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assignment_room_view(uuid, uuid, boolean) TO service_role;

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
    'expenseId', r.ledger_expense_id
  )
  FROM public.assignment_rooms r
  WHERE r.id = p_room_id
$$;

REVOKE ALL ON FUNCTION public.assignment_room_summary_json(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assignment_room_summary_json(uuid)
  TO service_role;

-- supersedes: public.get_assignment_room_completion(uuid, text) introduced 20261102046600
DROP FUNCTION public.get_assignment_room_completion(uuid, text);
-- supersedes: public.assignment_room_bill_breakdown(uuid) introduced 20261102046600
DROP FUNCTION public.assignment_room_bill_breakdown(uuid);
COMMIT;
