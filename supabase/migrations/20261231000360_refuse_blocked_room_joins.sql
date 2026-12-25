CREATE OR REPLACE FUNCTION "public"."room_participant_routes_to_account"("p_room_id" "uuid", "p_user_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.assignment_rooms r
    JOIN public.users u ON u.id = p_user_id AND u.onboarded AND u.deleted_at IS NULL
    WHERE r.id = p_room_id
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE (b.blocker_id = p_user_id AND b.blocked_id = r.host_user_id)
           OR (b.blocker_id = r.host_user_id AND b.blocked_id = p_user_id)
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.group_member_exclusions e
        JOIN public.groups g ON g.id = e.group_id
        WHERE r.group_target->>'kind' = 'existing'
          AND e.group_id = (r.group_target->>'groupId')::uuid
          AND e.user_id = p_user_id
          AND g.creator_id <> r.host_user_id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.groups g
        JOIN public.user_blocks b
          ON (b.blocker_id = p_user_id AND b.blocked_id = g.creator_id)
          OR (b.blocker_id = g.creator_id AND b.blocked_id = p_user_id)
        WHERE r.group_target->>'kind' = 'existing'
          AND g.id = (r.group_target->>'groupId')::uuid
          AND NOT public.is_member(g.id, p_user_id)
      )
  );
$$;

REVOKE ALL ON FUNCTION "public"."room_participant_routes_to_account"("p_room_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."room_participant_routes_to_account"("p_room_id" "uuid", "p_user_id" "uuid") TO "service_role";

CREATE OR REPLACE FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := auth.uid();
  v_room public.assignment_rooms%ROWTYPE;
  v_access guest_credentials.assignment_room_access%ROWTYPE;
  v_member guest_credentials.assignment_room_members%ROWTYPE;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_join_digest bytea;
  v_member_digest bytea;
  v_active_count integer;
  v_next_ordinal integer;
  v_group_id uuid;
  v_group_kind public.group_kind;
  v_group_creator uuid;
  v_dm_user_a uuid;
  v_dm_user_b uuid;
  v_dm_room boolean := false;
BEGIN
  IF p_room_id IS NULL
     OR p_join_token IS NULL
     OR p_join_token !~ '^armj1_[A-Za-z0-9_-]{43}$'
     OR p_member_token IS NULL
     OR p_member_token !~ '^armm1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  IF p_participant_id IS NULL
     OR p_person_ct IS NULL
     OR pg_catalog.octet_length(p_person_ct) NOT BETWEEN 29 AND 2048
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  v_join_digest := extensions.digest(convert_to(p_join_token, 'UTF8'), 'sha256');
  v_member_digest := extensions.digest(convert_to(p_member_token, 'UTF8'), 'sha256');

  SELECT * INTO v_room FROM public.assignment_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT m.* INTO v_member
  FROM guest_credentials.assignment_room_members m
  JOIN public.assignment_room_participants p
    ON p.room_id = m.room_id AND p.id = m.participant_id
  WHERE m.room_id = p_room_id AND m.token_digest = v_member_digest
  FOR UPDATE OF m, p;
  IF FOUND THEN
    SELECT * INTO v_participant
    FROM public.assignment_room_participants
    WHERE room_id = v_member.room_id AND id = v_member.participant_id
    FOR UPDATE;
    IF v_room.status = 'cancelled'
       OR v_member.revoked_at IS NOT NULL
       OR v_member.expires_at <= clock_timestamp()
       OR v_participant.removed_at IS NOT NULL
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;
    RETURN public.sealed_assignment_room_snapshot(
      p_room_id,
      v_participant.id,
      v_actor IS NOT NULL AND v_actor = v_room.host_user_id
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM guest_credentials.assignment_room_members
    WHERE token_digest = v_member_digest
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT * INTO v_access
  FROM guest_credentials.assignment_room_access
  WHERE room_id = p_room_id
  FOR UPDATE;
  IF NOT FOUND
     OR v_access.join_digest <> v_join_digest
     OR v_access.join_expires_at <= clock_timestamp()
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  IF v_room.status <> 'open' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;

  IF v_room.group_target->>'kind' = 'existing' THEN
    SELECT g.id, g.kind, g.creator_id, g.dm_user_a, g.dm_user_b
      INTO v_group_id, v_group_kind, v_group_creator, v_dm_user_a, v_dm_user_b
    FROM public.groups g
    WHERE g.id = (v_room.group_target->>'groupId')::uuid;
    v_dm_room := v_group_kind IS NOT DISTINCT FROM 'dm';
  END IF;
  IF v_dm_room AND (v_actor IS NULL
     OR (v_actor IS DISTINCT FROM v_dm_user_a AND v_actor IS DISTINCT FROM v_dm_user_b)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_room_pair_only';
  END IF;

  IF v_actor IS NOT NULL THEN
    PERFORM public.assert_user_contact_allowed(v_actor, v_room.host_user_id);
    IF v_group_id IS NOT NULL AND NOT public.is_member(v_group_id, v_actor) THEN
      PERFORM public.assert_user_contact_allowed(v_actor, v_group_creator);
    END IF;
  END IF;

  IF v_actor IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.users WHERE id = v_actor AND onboarded
     ) THEN
    SELECT * INTO v_participant
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id AND user_id = v_actor AND removed_at IS NULL
    FOR UPDATE;
    IF FOUND THEN
      SELECT * INTO v_member
      FROM guest_credentials.assignment_room_members
      WHERE room_id = p_room_id AND participant_id = v_participant.id
      FOR UPDATE;
      IF FOUND AND v_member.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
      END IF;

      INSERT INTO guest_credentials.assignment_room_members (
        room_id, participant_id, token_digest, expires_at, revoked_at
      ) VALUES (
        p_room_id, v_participant.id, v_member_digest,
        clock_timestamp() + interval '30 days', NULL
      )
      ON CONFLICT (room_id, participant_id) DO UPDATE
      SET token_digest = EXCLUDED.token_digest,
          expires_at = EXCLUDED.expires_at,
          revoked_at = NULL;

      RETURN public.sealed_assignment_room_snapshot(
        p_room_id,
        v_participant.id,
        v_actor = v_room.host_user_id
      );
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.assignment_room_participants
      WHERE room_id = p_room_id AND user_id = v_actor
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;

    IF v_room.group_target->>'kind' = 'existing' AND EXISTS (
      SELECT 1
      FROM public.group_member_exclusions
      WHERE group_id = (v_room.group_target->>'groupId')::uuid
        AND user_id = v_actor
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
    END IF;

    SELECT (count(*) FILTER (WHERE removed_at IS NULL))::integer,
           COALESCE(max(ordinal), -1) + 1
    INTO v_active_count, v_next_ordinal
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id;
    IF v_active_count >= 50 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'too_many_participants';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.assignment_room_participants
      WHERE room_id = p_room_id AND id = p_participant_id
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    INSERT INTO public.assignment_room_participants (
      room_id, id, ordinal, user_id, person_ct
    ) VALUES (
      p_room_id, p_participant_id, v_next_ordinal, v_actor, p_person_ct
    ) RETURNING * INTO v_participant;

    INSERT INTO guest_credentials.assignment_room_members (
      room_id, participant_id, token_digest, expires_at
    ) VALUES (
      p_room_id, v_participant.id, v_member_digest,
      clock_timestamp() + interval '30 days'
    );

    UPDATE public.assignment_rooms
    SET revision = revision + 1
    WHERE id = p_room_id;
    PERFORM public.broadcast_assignment_room(p_room_id);
    RETURN public.sealed_assignment_room_snapshot(p_room_id, v_participant.id, v_actor = v_room.host_user_id);
  END IF;

  IF v_dm_room THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_room_pair_only';
  END IF;

  SELECT (count(*) FILTER (WHERE removed_at IS NULL))::integer,
         COALESCE(max(ordinal), -1) + 1
  INTO v_active_count, v_next_ordinal
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id;
  IF v_active_count >= 50 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'too_many_participants';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.assignment_room_participants
    WHERE room_id = p_room_id AND id = p_participant_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  INSERT INTO public.assignment_room_participants (
    room_id, id, ordinal, user_id, person_ct
  ) VALUES (
    p_room_id, p_participant_id, v_next_ordinal, NULL, p_person_ct
  ) RETURNING * INTO v_participant;

  INSERT INTO guest_credentials.assignment_room_members (
    room_id, participant_id, token_digest, expires_at
  ) VALUES (
    p_room_id, v_participant.id, v_member_digest,
    clock_timestamp() + interval '30 days'
  );

  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;
  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN public.sealed_assignment_room_snapshot(p_room_id, v_participant.id, false);
END;
$_$;

REVOKE ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") TO "anon";
GRANT ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") TO "authenticated";
GRANT ALL ON FUNCTION "public"."join_assignment_room"("p_room_id" "uuid", "p_join_token" "text", "p_member_token" "text", "p_participant_id" "uuid", "p_person_ct" "bytea") TO "service_role";

CREATE OR REPLACE FUNCTION public.sealed_assignment_room_snapshot(p_room_id uuid, p_self_participant_id uuid, p_host boolean) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_room public.assignment_rooms%ROWTYPE;
  v_is_host boolean;
  v_snapshot jsonb;
BEGIN
  IF p_self_participant_id IS NULL OR p_host IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;

  IF v_room.header_ct IS NULL OR v_room.summary_ct IS NULL
     OR (
       v_room.group_target <> '{"kind":"new"}'::jsonb
       AND (
         pg_catalog.jsonb_typeof(v_room.group_target->'kind') IS DISTINCT FROM 'string'
         OR v_room.group_target->>'kind' IS DISTINCT FROM 'existing'
         OR pg_catalog.jsonb_typeof(v_room.group_target->'groupId') IS DISTINCT FROM 'string'
         OR (v_room.group_target->>'groupId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
         OR (v_room.group_target - 'kind' - 'groupId') IS DISTINCT FROM '{}'::jsonb
       )
     )
     OR EXISTS (
       SELECT 1
       FROM public.assignment_room_items i
       WHERE i.room_id = p_room_id
         AND i.draft_ct IS NULL
     )
     OR EXISTS (
       SELECT 1
       FROM public.assignment_room_participants p
       WHERE p.room_id = p_room_id
         AND p.person_ct IS NULL
         AND p.identity_erased_at IS NULL
     )
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  v_is_host := p_host IS TRUE;

  v_snapshot := jsonb_build_object(
    'id', v_room.id,
    'revision', v_room.revision,
    'status', v_room.status,
    'headerCt', E'\\x' || pg_catalog.encode(v_room.header_ct, 'hex'),
    'summaryCt', E'\\x' || pg_catalog.encode(v_room.summary_ct, 'hex'),
    'selfParticipantId', p_self_participant_id,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id,
        'ordinal', i.ordinal,
        'revision', i.revision,
        'quantityMilliunits', i.quantity_milliunits,
        'splitMode', i.split_mode,
        'ct', E'\\x' || pg_catalog.encode(i.draft_ct, 'hex')
      ) ORDER BY i.ordinal)
      FROM public.assignment_room_items i
      WHERE i.room_id = p_room_id
    ), '[]'::jsonb),
    'participants', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'ordinal', p.ordinal,
        'isGuest', p.user_id IS NULL
          OR (v_is_host AND NOT public.room_participant_routes_to_account(p_room_id, p.user_id)),
        'removed', p.removed_at IS NOT NULL,
        'erased', p.identity_erased_at IS NOT NULL,
        'done', p.done_at IS NOT NULL,
        'personCt', E'\\x' || pg_catalog.encode(p.person_ct, 'hex')
      ) ORDER BY p.ordinal)
      FROM public.assignment_room_participants p
      WHERE p.room_id = p_room_id
    ), '[]'::jsonb),
    'claims', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'itemId', c.item_id,
        'participantId', c.participant_id,
        'ticks', c.ticks
      ) ORDER BY i.ordinal, p.ordinal)
      FROM public.assignment_room_claims c
      JOIN public.assignment_room_items i
        ON i.room_id = c.room_id AND i.id = c.item_id
      JOIN public.assignment_room_participants p
        ON p.room_id = c.room_id AND p.id = c.participant_id
      WHERE c.room_id = p_room_id
    ), '[]'::jsonb),
    'topic', (
      SELECT a.broadcast_topic
      FROM guest_credentials.assignment_room_access a
      WHERE a.room_id = p_room_id
    )
  );

  IF NOT v_is_host THEN
    RETURN jsonb_build_object('role', 'participant', 'room', v_snapshot);
  END IF;

  RETURN jsonb_build_object(
    'role', 'host',
    'room', v_snapshot,
    'groupTarget', CASE
      WHEN v_room.group_target->>'kind' = 'existing'
        THEN jsonb_build_object(
          'kind', 'existing',
          'groupId', (v_room.group_target->>'groupId')::uuid
        )
      ELSE jsonb_build_object('kind', 'new')
    END,
    'participantRefs', COALESCE((
      SELECT jsonb_agg(
        CASE
          WHEN public.room_participant_routes_to_account(p_room_id, p.user_id)
            THEN jsonb_build_object(
              'participantId', p.id,
              'kind', 'user',
              'id', p.user_id
            )
          ELSE jsonb_build_object(
            'participantId', p.id,
            'kind', 'guest',
            'id', p.ledger_guest_id
          )
        END
        ORDER BY p.ordinal
      )
      FROM public.assignment_room_participants p
      WHERE p.room_id = p_room_id
    ), '[]'::jsonb)
  );
END;
$_$;

REVOKE ALL ON FUNCTION public.sealed_assignment_room_snapshot(p_room_id uuid, p_self_participant_id uuid, p_host boolean) FROM PUBLIC;
