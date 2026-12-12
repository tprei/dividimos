SET lock_timeout = '5s';

CREATE FUNCTION public.get_group_ledger_metadata(p_group_id uuid, p_chat_version smallint) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
BEGIN
  IF p_chat_version IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM public.assert_member_or_invited(p_group_id, v_viewer);
  RETURN public.ledger_group_metadata_json(p_group_id, v_viewer, p_chat_version);
END;
$$;

CREATE FUNCTION public.bootstrap_ledger(p_chat_version smallint) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
BEGIN
  IF p_chat_version IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  RETURN jsonb_build_object(
    'me', public.ledger_me_json(v_viewer),
    'groups', COALESCE((
      SELECT jsonb_agg(meta ORDER BY (meta ->> 'lastActivityAt')::timestamptz DESC NULLS LAST, gm.group_id)
      FROM public.group_members gm
      CROSS JOIN LATERAL public.ledger_group_metadata_json(gm.group_id, v_viewer, p_chat_version) AS m(meta)
      WHERE gm.user_id = v_viewer AND gm.status IN ('invited', 'accepted')
    ), '[]'::jsonb),
    'serverTime', now()
  );
END;
$$;

CREATE FUNCTION public.get_ledger_conversation(
  p_group_id uuid,
  p_message_before_created_at timestamptz,
  p_message_before_id uuid,
  p_event_before_created_at timestamptz,
  p_event_before_id bigint,
  p_limit integer,
  p_chat_version smallint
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
     OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
     OR p_chat_version IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  WITH page AS (
    SELECT m.id, m.created_at, row_number() OVER (ORDER BY m.created_at DESC, m.id DESC) AS row_no
    FROM public.chat_messages m
    WHERE m.group_id = p_group_id
      AND (m.ct IS NOT NULL OR m.erased_at IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b WHERE b.blocker_id = v_viewer AND b.blocked_id = m.sender_id
      )
      AND (p_message_before_id IS NULL
           OR (m.created_at, m.id) < (p_message_before_created_at, p_message_before_id))
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT p_limit + 1
  )
  SELECT
    COALESCE(jsonb_agg(public.sealed_chat_message_json(p.id) ORDER BY p.created_at DESC, p.id DESC)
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

CREATE OR REPLACE FUNCTION public.ledger_group_metadata_json(p_group_id uuid, p_viewer uuid, p_chat_version smallint) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH membership AS (
    SELECT group_id, status, invited_by, archived_at FROM public.group_members
    WHERE group_id = p_group_id AND user_id = p_viewer AND status IN ('invited', 'accepted')
  ), visible_messages AS NOT MATERIALIZED (
    SELECT m.id, m.sender_id, m.created_at, m.erased_at
    FROM public.chat_messages m
    WHERE m.group_id = p_group_id
      AND (m.ct IS NOT NULL OR m.erased_at IS NOT NULL)
      AND EXISTS (SELECT 1 FROM membership WHERE status = 'accepted')
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE b.blocker_id = p_viewer AND b.blocked_id = m.sender_id
      )
  )
  SELECT jsonb_build_object(
    'group', jsonb_build_object(
      'id', g.id, 'kind', g.kind, 'creatorId', g.creator_id,
      'dmUserA', g.dm_user_a, 'dmUserB', g.dm_user_b, 'createdAt', g.created_at,
      'ledgerVersion', CASE WHEN viewer.status = 'accepted' THEN g.ledger_version ELSE 0 END
    ),
    'profile', CASE WHEN g.kind = 'group' AND g.profile_ct IS NOT NULL THEN jsonb_build_object(
      'epoch', g.profile_epoch,
      'revision', g.profile_revision,
      'ct', to_jsonb(g.profile_ct)
    ) END,
    'dmCounterparty', CASE WHEN g.kind = 'dm' THEN
      public.ledger_user_profile_json(CASE WHEN g.dm_user_a = p_viewer THEN g.dm_user_b ELSE g.dm_user_a END)
    END,
    'dmState', CASE WHEN g.dm_closed_at IS NULL THEN 'normal' ELSE 'declined' END,
    'members', (
      SELECT jsonb_agg(jsonb_build_object(
        'groupId', gm.group_id, 'userId', gm.user_id, 'status', gm.status,
        'invitedBy', gm.invited_by, 'acceptedAt', gm.accepted_at,
        'user', public.ledger_user_profile_json(gm.user_id)
      ) ORDER BY gm.created_at, gm.user_id)
      FROM public.group_members gm
      WHERE gm.group_id = g.id
        AND (viewer.status = 'accepted' OR gm.user_id IN (p_viewer, viewer.invited_by))
    ),
    'lastEventId', CASE WHEN viewer.status = 'accepted' THEN COALESCE((
      SELECT max(ev.id) FROM public.group_events ev WHERE ev.group_id = g.id
    ), 0) ELSE 0 END,
    'lastMessage', (
      SELECT public.sealed_chat_message_json(m.id)
      FROM visible_messages m ORDER BY m.created_at DESC, m.id DESC LIMIT 1
    ),
    'unreadCount', (
      SELECT count(*)::integer FROM visible_messages m
      LEFT JOIN public.conversation_reads cr ON cr.group_id = g.id AND cr.user_id = p_viewer
      WHERE m.sender_id <> p_viewer
        AND (cr.last_read_message_id IS NULL OR (m.created_at, m.id) > (cr.last_read_at, cr.last_read_message_id))
    ),
    'lastActivityAt', CASE WHEN viewer.status = 'accepted' THEN GREATEST(
      g.created_at,
      (SELECT max(ev.created_at) FROM public.group_events ev WHERE ev.group_id = g.id AND ev.kind <> 'assignment_room_opened'),
      (SELECT max(m.created_at) FROM visible_messages m)
    ) END,
    'archivedAt', CASE WHEN viewer.status = 'accepted' THEN viewer.archived_at END,
    'financialHistorySharedAt', CASE WHEN viewer.status = 'accepted' THEN g.financial_history_shared_at END,
    'formerMembers', CASE WHEN viewer.status = 'accepted' THEN COALESCE((
      SELECT jsonb_agg(public.ledger_user_profile_json(d.user_id) ORDER BY d.user_id)
      FROM (
        SELECT f.user_id FROM public.ledger_membership_facts f WHERE f.group_id = g.id AND f.change = 'departed'
        UNION
        SELECT dep.user_id FROM public.group_member_departures dep WHERE dep.group_id = g.id
      ) d
      WHERE EXISTS (SELECT 1 FROM public.users u WHERE u.id = d.user_id)
        AND NOT EXISTS (
          SELECT 1 FROM public.group_members gm
          WHERE gm.group_id = g.id AND gm.user_id = d.user_id AND gm.status = 'accepted'
        )
    ), '[]'::jsonb) ELSE '[]'::jsonb END
  )
  FROM membership viewer
  JOIN public.groups g ON g.id = viewer.group_id
$$;

REVOKE ALL ON FUNCTION public.ledger_group_metadata_json(p_group_id uuid, p_viewer uuid, p_chat_version smallint)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_group_ledger_metadata(p_group_id uuid, p_chat_version smallint)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_group_ledger_metadata(p_group_id uuid, p_chat_version smallint)
  TO authenticated;

REVOKE ALL ON FUNCTION public.bootstrap_ledger(p_chat_version smallint)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.bootstrap_ledger(p_chat_version smallint)
  TO authenticated;

REVOKE ALL ON FUNCTION public.get_ledger_conversation(p_group_id uuid, p_message_before_created_at timestamptz, p_message_before_id uuid, p_event_before_created_at timestamptz, p_event_before_id bigint, p_limit integer, p_chat_version smallint)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_ledger_conversation(p_group_id uuid, p_message_before_created_at timestamptz, p_message_before_id uuid, p_event_before_created_at timestamptz, p_event_before_id bigint, p_limit integer, p_chat_version smallint)
  TO authenticated;
