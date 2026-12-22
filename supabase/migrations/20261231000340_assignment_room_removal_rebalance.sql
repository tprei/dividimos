CREATE OR REPLACE FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_access guest_credentials.assignment_room_access%ROWTYPE;
  v_host_participant_id uuid;
  v_old_topic text;
  v_new_topic text;
  v_shared_item_ids uuid[];
  v_item_id uuid;
BEGIN
  v_actor := public.current_user_id();
  IF p_room_id IS NULL OR p_participant_id IS NULL
     OR p_expected_revision IS NULL OR p_expected_revision < 1
     OR p_join_token IS NULL
     OR p_join_token !~ '^armj1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  IF v_room.host_user_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_host_required';
  END IF;
  -- A closed room is still correctable by its host: the review screen needs a
  -- way out when someone's group permission changed after they joined.
  IF v_room.status NOT IN ('open', 'closed') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;
  IF v_room.revision <> p_expected_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  SELECT * INTO v_participant
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND id = p_participant_id
  FOR UPDATE;
  IF NOT FOUND OR v_participant.removed_at IS NOT NULL OR v_participant.ordinal = 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT * INTO v_access
  FROM guest_credentials.assignment_room_access
  WHERE room_id = p_room_id
  FOR UPDATE;
  v_old_topic := v_access.broadcast_topic;

  UPDATE public.assignment_room_participants
  SET removed_at = clock_timestamp()
  WHERE room_id = p_room_id AND id = p_participant_id;
  SELECT ARRAY(
    SELECT i.id
    FROM public.assignment_room_items i
    JOIN public.assignment_room_claims c ON c.room_id = i.room_id AND c.item_id = i.id
    WHERE i.room_id = p_room_id
      AND c.participant_id = p_participant_id
      AND i.split_mode = 'shared'
    ORDER BY i.id
    FOR UPDATE OF i
  ) INTO v_shared_item_ids;
  DELETE FROM public.assignment_room_claims
  WHERE room_id = p_room_id AND participant_id = p_participant_id;
  UPDATE public.assignment_room_items
  SET revision = revision + 1
  WHERE room_id = p_room_id AND id = ANY(v_shared_item_ids);
  FOREACH v_item_id IN ARRAY v_shared_item_ids LOOP
    PERFORM public.rebalance_assignment_room_shared_item(p_room_id, v_item_id);
  END LOOP;
  UPDATE guest_credentials.assignment_room_members
  SET revoked_at = clock_timestamp()
  WHERE room_id = p_room_id
    AND participant_id = p_participant_id
    AND revoked_at IS NULL;

  v_new_topic := 'assignment:' || p_room_id::text || ':' || rtrim(
    translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'),
    '='
  );
  UPDATE guest_credentials.assignment_room_access
  SET join_digest = extensions.digest(convert_to(p_join_token, 'UTF8'), 'sha256'),
      join_expires_at = clock_timestamp() + interval '7 days',
      broadcast_topic = v_new_topic
  WHERE room_id = p_room_id;
  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;

  SELECT id INTO v_host_participant_id
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND user_id = v_actor AND removed_at IS NULL;
  PERFORM public.broadcast_assignment_room(p_room_id, 'access_changed', v_old_topic);
  RETURN public.assignment_room_view(p_room_id, v_host_participant_id, true);
END;
$_$;

REVOKE ALL ON FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") TO "service_role";
GRANT ALL ON FUNCTION "public"."remove_assignment_room_participant"("p_room_id" "uuid", "p_participant_id" "uuid", "p_expected_revision" bigint, "p_join_token" "text") TO "authenticated";

CREATE OR REPLACE FUNCTION "public"."delete_account"("p_user_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_deleted_at timestamptz;
  v_groups uuid[];
  v_keyring_groups uuid[];
  v_group_id uuid;
  v_room_id uuid;
  v_message_id uuid;
  v_handle text;
  v_constraint text;
  v_touched record;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 27110200));
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  SELECT COALESCE(array_agg(source.group_id ORDER BY source.group_id), ARRAY[]::uuid[]) INTO v_groups
  FROM (
    SELECT g.id AS group_id FROM public.groups g
    WHERE g.creator_id = p_user_id OR g.dm_user_a = p_user_id OR g.dm_user_b = p_user_id
    UNION
    SELECT gm.group_id FROM public.group_members gm WHERE gm.user_id = p_user_id
    UNION
    SELECT v.group_id FROM public.ledger_expense_versions v WHERE v.participant_user_ids @> ARRAY[p_user_id]
    UNION
    SELECT e.group_id FROM public.ledger_expenses e WHERE e.creator_id = p_user_id
    UNION
    SELECT s.group_id FROM public.ledger_settlements s
    WHERE (s.from_kind = 'user' AND s.from_id = p_user_id) OR s.to_user_id = p_user_id
    UNION
    SELECT lg.group_id FROM public.ledger_guests lg WHERE lg.claimed_by = p_user_id
    UNION
    SELECT m.group_id FROM public.chat_messages m WHERE m.sender_id = p_user_id
    UNION
    SELECT ev.group_id FROM public.group_events ev WHERE ev.actor_id = p_user_id OR ev.subject_user_id = p_user_id
  ) source;
  FOREACH v_group_id IN ARRAY v_groups LOOP
    PERFORM public.lock_group(v_group_id);
  END LOOP;

  FOR v_room_id IN
    SELECT r.id FROM public.assignment_rooms r
    WHERE r.host_user_id = p_user_id OR EXISTS (
      SELECT 1 FROM public.assignment_room_participants p WHERE p.room_id = r.id AND p.user_id = p_user_id
    ) ORDER BY r.id
  LOOP
    PERFORM 1 FROM public.assignment_rooms WHERE id = v_room_id FOR UPDATE;
  END LOOP;

  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;

  LOOP
    v_handle := 'deleted_' || encode(extensions.gen_random_bytes(11), 'hex');
    BEGIN
      UPDATE public.users SET
        name = 'Conta excluída', email = '', handle = v_handle,
        avatar_url = NULL, pix_ct = NULL,
        onboarded = false, is_bot = false,
        notification_preferences = '{"expenses":false,"settlements":false,"nudges":false,"groups":false,"messages":false}'::jsonb,
        deleted_at = COALESCE(deleted_at, now()), updated_at = now()
      WHERE id = p_user_id RETURNING deleted_at INTO v_deleted_at;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_constraint <> 'users_handle_key' THEN RAISE; END IF;
    END;
  END LOOP;

  UPDATE public.groups g SET creator_id = successor.user_id
  FROM LATERAL (
    SELECT gm.group_id, gm.user_id,
      row_number() OVER (PARTITION BY gm.group_id ORDER BY gm.accepted_at NULLS LAST, gm.created_at, gm.user_id) AS position
    FROM public.group_members gm
    JOIN public.users u ON u.id = gm.user_id
    WHERE gm.user_id <> p_user_id AND gm.status = 'accepted' AND u.deleted_at IS NULL
  ) successor
  WHERE g.creator_id = p_user_id AND successor.group_id = g.id AND successor.position = 1;

  UPDATE public.groups g SET rotation_required_at = now()
  WHERE g.current_epoch IS NOT NULL AND g.dm_closed_at IS NULL AND EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = g.id AND gm.user_id = p_user_id AND gm.status IN ('invited', 'accepted')
  );

  SELECT COALESCE(array_agg(g.id ORDER BY g.id), ARRAY[]::uuid[]) INTO v_keyring_groups
  FROM public.groups g
  WHERE g.id = ANY(v_groups) AND g.current_epoch IS NOT NULL AND g.dm_closed_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.group_members gm
      WHERE gm.group_id = g.id AND gm.user_id = p_user_id AND gm.status IN ('invited', 'accepted')
    );

  PERFORM realtime.send(
    jsonb_build_object('group_id', flagged_group_id),
    'keyring',
    'group:' || flagged_group_id::text,
    true
  )
  FROM unnest(v_keyring_groups) AS flagged_group_id;

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', gm.group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = ANY(v_keyring_groups) AND gm.status = 'invited';

  DELETE FROM public.group_member_pix WHERE user_id = p_user_id;
  DELETE FROM public.group_members WHERE user_id = p_user_id;
  UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
  WHERE created_by = p_user_id AND (is_active OR sealed_keyring IS NOT NULL);
  UPDATE guest_credentials.ledger_claim_tokens
  SET revoked_at = clock_timestamp(), sealed_keyring = NULL, sealed_preview = NULL
  WHERE created_by = p_user_id AND revoked_at IS NULL;
  DELETE FROM public.push_subscriptions WHERE user_id = p_user_id;
  DELETE FROM public.conversation_reads WHERE user_id = p_user_id;
  DELETE FROM public.vendor_charges WHERE user_id = p_user_id;
  DELETE FROM public.rate_limit_counters WHERE subject = p_user_id::text;
  DELETE FROM public.keyring_wraps WHERE recipient_id = p_user_id;
  DELETE FROM public.account_key_backups WHERE user_id = p_user_id;
  DELETE FROM public.device_approval_requests WHERE user_id = p_user_id;
  DELETE FROM public.account_devices WHERE user_id = p_user_id;

  UPDATE public.group_events SET notified_at = now()
  WHERE actor_id = p_user_id AND notified_at IS NULL;
  DELETE FROM public.user_blocks WHERE blocker_id = p_user_id OR blocked_id = p_user_id;
  DELETE FROM public.dm_opt_outs WHERE user_id = p_user_id OR other_user_id = p_user_id;

  DELETE FROM guest_credentials.assignment_room_members m
  USING public.assignment_room_participants p
  WHERE m.room_id = p.room_id AND m.participant_id = p.id AND p.user_id = p_user_id;

  FOR v_touched IN
    WITH removed AS (
      DELETE FROM public.assignment_room_claims c
      USING public.assignment_room_participants p, public.assignment_rooms r
      WHERE c.room_id = p.room_id AND c.participant_id = p.id
        AND r.id = c.room_id AND r.status <> 'finalized' AND p.user_id = p_user_id
      RETURNING c.room_id, c.item_id
    )
    UPDATE public.assignment_room_items i SET revision = i.revision + 1
    WHERE EXISTS (SELECT 1 FROM removed x WHERE x.room_id = i.room_id AND x.item_id = i.id)
    RETURNING i.room_id, i.id, i.split_mode
  LOOP
    IF v_touched.split_mode = 'shared' THEN
      PERFORM public.rebalance_assignment_room_shared_item(v_touched.room_id, v_touched.id);
    END IF;
  END LOOP;

  PERFORM public.erase_room_participant_identity(p_user_id);

  FOR v_room_id IN
    SELECT r.id FROM public.assignment_rooms r
    WHERE r.host_user_id = p_user_id AND r.status <> 'finalized' ORDER BY r.id
  LOOP
    UPDATE public.assignment_rooms SET status = 'cancelled', closed_at = COALESCE(closed_at, now()), revision = revision + 1
    WHERE id = v_room_id;
    PERFORM public.broadcast_assignment_room(v_room_id);
    DELETE FROM public.assignment_rooms WHERE id = v_room_id;
  END LOOP;

  UPDATE public.assignment_rooms SET room_owner_key_ct = NULL
  WHERE host_user_id = p_user_id AND room_owner_key_ct IS NOT NULL;

  FOR v_room_id IN
    SELECT DISTINCT p.room_id FROM public.assignment_room_participants p
    WHERE p.user_id = p_user_id ORDER BY p.room_id
  LOOP
    UPDATE public.assignment_rooms SET revision = revision + 1 WHERE id = v_room_id;
    PERFORM public.broadcast_assignment_room(v_room_id);
  END LOOP;

  FOR v_message_id IN
    SELECT m.id FROM public.chat_messages m
    WHERE m.sender_id = p_user_id AND m.erased_at IS NULL
    ORDER BY m.group_id, m.created_at, m.id
  LOOP
    PERFORM public.erase_chat_message_content(v_message_id);
  END LOOP;

  DELETE FROM realtime.messages r
  WHERE CASE WHEN r.event IN ('message', 'sealed_message') THEN
    r.payload -> 'message' ->> 'senderId' = p_user_id::text
    AND (r.payload -> 'message' ->> 'content' IS NOT NULL
         OR r.payload -> 'message' ->> 'ct' IS NOT NULL)
  ELSE
    r.inserted_at < now() AND r.payload::text LIKE '%' || p_user_id::text || '%'
  END;

  FOREACH v_group_id IN ARRAY v_groups LOOP
    PERFORM public.broadcast_user(gm.user_id, v_group_id)
    FROM public.group_members gm WHERE gm.group_id = v_group_id;
    PERFORM realtime.send(jsonb_build_object('group_id', v_group_id),
      'chat_activity', 'group:' || v_group_id::text, true);
  END LOOP;
  RETURN jsonb_build_object('userId', p_user_id, 'deletedAt', to_jsonb(v_deleted_at));
END;
$$;

REVOKE ALL ON FUNCTION "public"."delete_account"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_account"("p_user_id" "uuid") TO "service_role";
