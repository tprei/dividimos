CREATE FUNCTION public.ledger_group_metadata_json(p_group_id uuid, p_viewer uuid) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH membership AS (
    SELECT group_id, status, invited_by, archived_at FROM public.group_members
    WHERE group_id = p_group_id AND user_id = p_viewer AND status IN ('invited', 'accepted')
  ), visible_messages AS NOT MATERIALIZED (
    SELECT m.id, m.sender_id, m.created_at, m.erased_at, m.content
    FROM public.chat_messages m
    WHERE m.group_id = p_group_id
      AND EXISTS (SELECT 1 FROM membership WHERE status = 'accepted')
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE b.blocker_id = p_viewer AND b.blocked_id = m.sender_id
      )
  )
  SELECT jsonb_build_object(
    'group', jsonb_build_object(
      'id', g.id, 'kind', g.kind, 'name', g.name, 'creatorId', g.creator_id,
      'dmUserA', g.dm_user_a, 'dmUserB', g.dm_user_b, 'createdAt', g.created_at,
      'ledgerVersion', CASE WHEN viewer.status = 'accepted' THEN g.ledger_version ELSE 0 END
    ),
    'dmCounterparty', CASE WHEN g.kind = 'dm' THEN
      public.ledger_user_profile_json(CASE WHEN g.dm_user_a = p_viewer THEN g.dm_user_b ELSE g.dm_user_a END)
    END,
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
    'avatar', CASE
      WHEN viewer.status = 'accepted' AND g.kind = 'group' AND g.avatar_photo_id IS NOT NULL
        THEN jsonb_build_object('kind', 'photo', 'photoId', g.avatar_photo_id)
      WHEN viewer.status = 'accepted' AND g.kind = 'group' AND g.avatar_emoji IS NOT NULL
        THEN jsonb_build_object('kind', 'emoji', 'emoji', g.avatar_emoji)
      ELSE jsonb_build_object('kind', 'initials')
    END,
    'lastEventId', CASE WHEN viewer.status = 'accepted' THEN COALESCE((
      SELECT max(ev.id) FROM public.group_events ev WHERE ev.group_id = g.id
    ), 0) ELSE 0 END,
    'lastMessage', (
      SELECT jsonb_build_object(
        'content', m.content, 'erased', m.erased_at IS NOT NULL, 'senderId', m.sender_id,
        'createdAt', m.created_at, 'sender', public.ledger_user_profile_json(m.sender_id)
      ) FROM visible_messages m ORDER BY m.created_at DESC, m.id DESC LIMIT 1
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
REVOKE ALL ON FUNCTION public.ledger_group_metadata_json(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.get_group_ledger_metadata(p_group_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
BEGIN
  PERFORM public.assert_member_or_invited(p_group_id, v_viewer);
  RETURN public.ledger_group_metadata_json(p_group_id, v_viewer);
END;
$$;
REVOKE ALL ON FUNCTION public.get_group_ledger_metadata(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_group_ledger_metadata(uuid) TO authenticated;

CREATE FUNCTION public.bootstrap_ledger() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_viewer uuid := public.current_user_id();
BEGIN
  RETURN jsonb_build_object(
    'me', public.ledger_me_json(v_viewer),
    'groups', COALESCE((
      SELECT jsonb_agg(meta ORDER BY (meta ->> 'lastActivityAt')::timestamptz DESC NULLS LAST, gm.group_id)
      FROM public.group_members gm
      CROSS JOIN LATERAL public.ledger_group_metadata_json(gm.group_id, v_viewer) AS m(meta)
      WHERE gm.user_id = v_viewer AND gm.status IN ('invited', 'accepted')
    ), '[]'::jsonb),
    'serverTime', now()
  );
END;
$$;
REVOKE ALL ON FUNCTION public.bootstrap_ledger() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bootstrap_ledger() TO authenticated;
