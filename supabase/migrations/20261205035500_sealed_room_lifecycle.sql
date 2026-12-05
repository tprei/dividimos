SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.list_hosted_assignment_rooms()
RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();
  RETURN jsonb_build_object('rooms', COALESCE((
    SELECT jsonb_agg(v.room ORDER BY v.created_at DESC, v.id DESC)
    FROM (
      SELECT public.assignment_room_summary_json(r.id) AS room, r.created_at, r.id
      FROM public.assignment_rooms r
      WHERE r.host_user_id = v_actor
        AND r.status IN ('open', 'closed')
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT 20
    ) v
  ), '[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.get_assignment_room_key(p_room_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_room public.assignment_rooms%ROWTYPE;
  v_group_id uuid;
BEGIN
  IF p_room_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;

  IF v_actor = v_room.host_user_id THEN
    IF v_room.room_owner_key_ct IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    RETURN jsonb_build_object(
      'kind', 'owner',
      'ct', '\x' || encode(v_room.room_owner_key_ct, 'hex')
    );
  END IF;

  IF v_room.group_target->>'kind' = 'existing' THEN
    v_group_id := (v_room.group_target->>'groupId')::uuid;
  ELSIF v_room.ledger_expense_id IS NOT NULL THEN
    SELECT e.group_id INTO v_group_id FROM public.ledger_expenses e WHERE e.id = v_room.ledger_expense_id;
  END IF;
  IF v_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
  IF NOT public.is_member(v_group_id, v_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.assignment_room_participants p
    WHERE p.room_id = p_room_id AND p.user_id = v_actor AND p.removed_at IS NULL
  ) THEN
    IF EXISTS (
      SELECT 1 FROM public.assignment_room_participants p
      WHERE p.room_id = p_room_id AND p.user_id = v_actor
    ) OR EXISTS (
      SELECT 1 FROM public.user_blocks b
      WHERE (b.blocker_id = v_actor AND b.blocked_id = v_room.host_user_id)
         OR (b.blocker_id = v_room.host_user_id AND b.blocked_id = v_actor)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
    END IF;
    IF v_room.status <> 'open' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
    END IF;
  END IF;

  IF v_room.room_key_ct IS NULL OR v_room.room_key_epoch IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  RETURN jsonb_build_object(
    'kind', 'group',
    'groupId', v_group_id,
    'epoch', v_room.room_key_epoch,
    'ct', '\x' || encode(v_room.room_key_ct, 'hex')
  );
END;
$$;

CREATE FUNCTION public.sealed_assignment_room_summary(p_room_id uuid)
RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'id', r.id,
    'groupId', CASE WHEN r.group_target->>'kind' = 'existing'
      THEN (r.group_target->>'groupId')::uuid END,
    'status', r.status,
    'revision', r.revision,
    'headerCt', E'\\x' || pg_catalog.encode(r.header_ct, 'hex'),
    'summaryCt', E'\\x' || pg_catalog.encode(r.summary_ct, 'hex'),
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
        'personCt', E'\\x' || pg_catalog.encode(p.person_ct, 'hex')
      ) ORDER BY p.ordinal)
      FROM public.assignment_room_participants p
      WHERE p.room_id = r.id
        AND p.removed_at IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.assignment_room_claims c
          WHERE c.room_id = r.id
            AND c.participant_id = p.id
        )
    ), '[]'::jsonb),
    'host', public.ledger_user_profile_json(r.host_user_id),
    'createdAt', to_jsonb(r.created_at),
    'expenseId', r.ledger_expense_id
  )
  FROM public.assignment_rooms r
  WHERE r.id = p_room_id;
$$;

CREATE FUNCTION public.sealed_room_opened_payload(p_room_id uuid)
RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object('roomId', r.id)
  FROM public.assignment_rooms r
  WHERE r.id = p_room_id;
$$;

CREATE OR REPLACE FUNCTION public.erase_room_participant_identity(p_user_id uuid)
RETURNS void
  LANGUAGE sql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  UPDATE public.assignment_room_participants
  SET person_ct = NULL,
      identity_erased_at = COALESCE(identity_erased_at, pg_catalog.now()),
      removed_at = COALESCE(removed_at, pg_catalog.now())
  WHERE user_id = p_user_id;
$$;

CREATE OR REPLACE FUNCTION public.enforce_assignment_room_immutability()
RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_old jsonb := to_jsonb(OLD);
  v_new jsonb := to_jsonb(NEW);
  v_identity_erasure boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'assignment_room_participants' THEN
    v_identity_erasure := COALESCE(
      v_new->'identity_erased_at' IS DISTINCT FROM 'null'::jsonb
        AND v_new->'person_ct' = 'null'::jsonb, false)
      AND v_new->'user_id' IS NOT DISTINCT FROM v_old->'user_id'
      AND EXISTS (
        SELECT 1 FROM public.users
        WHERE id = (v_old->>'user_id')::uuid AND deleted_at IS NOT NULL
      );
  END IF;

  IF TG_TABLE_NAME = 'assignment_rooms' AND (
    v_new->'id' IS DISTINCT FROM v_old->'id'
    OR v_new->'host_user_id' IS DISTINCT FROM v_old->'host_user_id'
    OR v_new->'group_target' IS DISTINCT FROM v_old->'group_target'
    OR v_new->'header_ct' IS DISTINCT FROM v_old->'header_ct'
    OR v_new->'summary_ct' IS DISTINCT FROM v_old->'summary_ct'
    OR v_new->'created_at' IS DISTINCT FROM v_old->'created_at'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'assignment_room_identity_immutable';
  ELSIF TG_TABLE_NAME = 'assignment_room_items' AND (
    v_new->'id' IS DISTINCT FROM v_old->'id'
    OR v_new->'room_id' IS DISTINCT FROM v_old->'room_id'
    OR v_new->'draft_ct' IS DISTINCT FROM v_old->'draft_ct'
    OR v_new->'ordinal' IS DISTINCT FROM v_old->'ordinal'
    OR v_new->'quantity_milliunits' IS DISTINCT FROM v_old->'quantity_milliunits'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'assignment_room_item_identity_immutable';
  ELSIF TG_TABLE_NAME = 'assignment_room_participants' AND (
    v_new->'room_id' IS DISTINCT FROM v_old->'room_id'
    OR v_new->'id' IS DISTINCT FROM v_old->'id'
    OR v_new->'ordinal' IS DISTINCT FROM v_old->'ordinal'
    OR (NOT v_identity_erasure AND (
      v_new->'person_ct' IS DISTINCT FROM v_old->'person_ct'
      OR v_new->'identity_erased_at' IS DISTINCT FROM v_old->'identity_erased_at'
    ))
    OR (pg_trigger_depth() = 1 AND v_new->'user_id' IS DISTINCT FROM v_old->'user_id')
    OR ((v_old->>'ordinal')::integer = 0
      AND v_new->'removed_at' IS DISTINCT FROM 'null'::jsonb
      AND NOT v_identity_erasure)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'assignment_room_participant_identity_immutable';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.announce_assignment_room(p_room_id uuid)
RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_kind text;
  v_group_id uuid;
  v_host uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_event_id bigint;
BEGIN
  v_actor := public.current_user_id();

  SELECT group_target->>'kind', (group_target->>'groupId')::uuid, host_user_id
    INTO v_kind, v_group_id, v_host
  FROM public.assignment_rooms
  WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_kind IS DISTINCT FROM 'existing' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;
  IF v_host <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;

  PERFORM public.lock_group(v_group_id);

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  PERFORM public.assert_member(v_group_id, v_actor);

  -- Announcing is idempotent: a retry returns the event already emitted for
  -- this room instead of spamming the feed with a second "room opened".
  SELECT id INTO v_event_id
  FROM public.group_events
  WHERE group_id = v_group_id
    AND kind = 'assignment_room_opened'
    AND payload->>'roomId' = p_room_id::text;
  IF FOUND THEN
    RETURN jsonb_build_object('eventId', v_event_id);
  END IF;

  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;
  IF v_room.status <> 'open' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;

  v_event_id := public.emit_ledger_event(
    v_group_id,
    'assignment_room_opened',
    v_actor,
    p_payload => public.sealed_room_opened_payload(p_room_id)
  );
  PERFORM public.broadcast_group(
    v_group_id,
    (SELECT ledger_version FROM public.groups WHERE id = v_group_id),
    v_event_id
  );
  RETURN jsonb_build_object('eventId', v_event_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.assignment_room_view(
  p_room_id uuid,
  p_self_participant_id uuid,
  p_host boolean
) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, guest_credentials, pg_temp
AS $$
  SELECT public.sealed_assignment_room_snapshot(p_room_id, p_self_participant_id, p_host);
$$;

CREATE OR REPLACE FUNCTION public.assignment_room_summary_json(p_room_id uuid)
RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT public.sealed_assignment_room_summary(p_room_id);
$$;

REVOKE ALL ON FUNCTION public.get_assignment_room_key(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_assignment_room_key(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.assignment_room_summary_json(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.assignment_room_summary_json(uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.assignment_room_view(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.assignment_room_view(uuid, uuid, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.assignment_room_summary_json(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.assignment_room_summary_json(uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.announce_assignment_room(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.announce_assignment_room(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.get_assignment_room_key(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_assignment_room_key(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.sealed_assignment_room_summary(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.sealed_room_opened_payload(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.erase_room_participant_identity(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.enforce_assignment_room_immutability() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.announce_assignment_room(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.announce_assignment_room(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.assignment_room_view(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.assignment_room_view(uuid, uuid, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.assignment_room_summary_json(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.assignment_room_summary_json(uuid) TO service_role;
