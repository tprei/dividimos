SET lock_timeout = '5s';

BEGIN;

LOCK TABLE public.expenses, public.expense_versions, public.settlements, public.guests, public.group_balances, guest_credentials.claim_tokens, public.assignment_rooms, public.group_events, public.users IN ACCESS EXCLUSIVE MODE;
SELECT public.assert_financial_retirement_empty();
-- supersedes: public.get_activity(bigint, integer) introduced 20261102041300
DROP FUNCTION public.get_activity(bigint, integer);
-- supersedes: public.get_conversation(uuid, timestamptz, uuid, timestamptz, bigint, integer) introduced 20261102041300
DROP FUNCTION public.get_conversation(uuid, timestamptz, uuid, timestamptz, bigint, integer);
-- supersedes: public.get_conversation_v2(uuid, timestamptz, uuid, timestamptz, bigint, integer) introduced 20261102041300
DROP FUNCTION public.get_conversation_v2(uuid, timestamptz, uuid, timestamptz, bigint, integer);
-- supersedes: public.ledger_event_json(bigint) introduced 20261102041300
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

CREATE OR REPLACE FUNCTION public.get_ledger_conversation(
  p_group_id uuid,
  p_message_before_created_at timestamptz DEFAULT NULL,
  p_message_before_id uuid DEFAULT NULL,
  p_event_before_created_at timestamptz DEFAULT NULL,
  p_event_before_id bigint DEFAULT NULL,
  p_limit integer DEFAULT 50
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
  v_messages jsonb;
  v_message_cursor jsonb;
  v_messages_complete boolean;
  v_events jsonb;
  v_event_cursor jsonb;
  v_events_complete boolean;
BEGIN
  PERFORM public.assert_member(p_group_id, v_viewer);
  IF (p_message_before_created_at IS NULL) <> (p_message_before_id IS NULL)
     OR (p_event_before_created_at IS NULL) <> (p_event_before_id IS NULL)
     OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  -- Each stream reads p_limit + 1 rows: the surplus row proves another page exists
  -- and is dropped before the cursor is taken from the last returned row.
  WITH page AS (
    SELECT m.id, m.created_at, row_number() OVER (ORDER BY m.created_at DESC, m.id DESC) AS row_no
    FROM public.chat_messages m
    WHERE m.group_id = p_group_id
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b WHERE b.blocker_id = v_viewer AND b.blocked_id = m.sender_id
      )
      AND (p_message_before_id IS NULL
           OR (m.created_at, m.id) < (p_message_before_created_at, p_message_before_id))
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT p_limit + 1
  )
  SELECT
    COALESCE(jsonb_agg(public.ledger_chat_message_json(p.id) ORDER BY p.created_at DESC, p.id DESC)
      FILTER (WHERE p.row_no <= p_limit), '[]'::jsonb),
    count(*) <= p_limit,
    COALESCE((
      SELECT jsonb_build_object('createdAt', last_row.created_at, 'id', last_row.id)
      FROM page last_row
      WHERE last_row.row_no = p_limit AND (SELECT count(*) FROM page) > p_limit
    ), 'null'::jsonb)
  INTO v_messages, v_messages_complete, v_message_cursor
  FROM page p;

  WITH page AS (
    SELECT ev.id, ev.created_at, ev.kind,
      CASE
        WHEN ev.kind = 'assignment_room_opened'
         AND ev.payload ->> 'roomId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (ev.payload ->> 'roomId')::uuid
      END AS room_id,
      row_number() OVER (ORDER BY ev.created_at DESC, ev.id DESC) AS row_no
    FROM public.group_events ev
    WHERE ev.group_id = p_group_id
      AND (p_event_before_id IS NULL
           OR (ev.created_at, ev.id) < (p_event_before_created_at, p_event_before_id))
    ORDER BY ev.created_at DESC, ev.id DESC
    LIMIT p_limit + 1
  )
  SELECT
    COALESCE(jsonb_agg(
      CASE WHEN p.kind = 'assignment_room_opened' THEN
        public.ledger_event_json(p.id) || jsonb_build_object(
          'assignmentRoom', CASE
            WHEN EXISTS (
              SELECT 1 FROM public.assignment_rooms ar
              JOIN public.user_blocks b
                ON (b.blocker_id = v_viewer AND b.blocked_id = ar.host_user_id)
                OR (b.blocker_id = ar.host_user_id AND b.blocked_id = v_viewer)
              WHERE ar.id = p.room_id
            ) AND NOT EXISTS (
              SELECT 1 FROM public.assignment_room_participants ap
              WHERE ap.room_id = p.room_id AND ap.user_id = v_viewer AND ap.removed_at IS NULL
            ) THEN NULL
            ELSE public.assignment_room_summary_json(p.room_id)
          END,
          'assignmentRoomAccess', CASE
            WHEN EXISTS (
              SELECT 1 FROM public.assignment_room_participants ap
              WHERE ap.room_id = p.room_id AND ap.user_id = v_viewer AND ap.removed_at IS NULL
            ) THEN 'joined'
            WHEN EXISTS (
              SELECT 1 FROM public.assignment_room_participants ap
              WHERE ap.room_id = p.room_id AND ap.user_id = v_viewer
            ) THEN 'removed'
            ELSE 'none'
          END
        )
      ELSE public.ledger_event_json(p.id)
      END
      ORDER BY p.created_at DESC, p.id DESC
    ) FILTER (WHERE p.row_no <= p_limit), '[]'::jsonb),
    count(*) <= p_limit,
    COALESCE((
      SELECT jsonb_build_object('createdAt', last_row.created_at, 'id', last_row.id)
      FROM page last_row
      WHERE last_row.row_no = p_limit AND (SELECT count(*) FROM page) > p_limit
    ), 'null'::jsonb)
  INTO v_events, v_events_complete, v_event_cursor
  FROM page p;

  RETURN jsonb_build_object(
    'messages', v_messages,
    'messageCursor', v_message_cursor,
    'messagesComplete', v_messages_complete,
    'events', v_events,
    'eventCursor', v_event_cursor,
    'eventsComplete', v_events_complete,
    'readWatermark', (
      SELECT jsonb_build_object('lastReadAt', cr.last_read_at, 'lastReadMessageId', cr.last_read_message_id)
      FROM public.conversation_reads cr
      WHERE cr.user_id = v_viewer AND cr.group_id = p_group_id AND cr.last_read_message_id IS NOT NULL
    )
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_ledger_conversation(uuid, timestamptz, uuid, timestamptz, bigint, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_ledger_conversation(uuid, timestamptz, uuid, timestamptz, bigint, integer)
  TO authenticated;
COMMIT;
