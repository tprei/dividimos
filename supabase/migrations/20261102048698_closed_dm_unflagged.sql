-- A closed DM takes no new content, so it never holds a rotation flag: no writer
-- flags it, the decline that closes it clears it, 20261102048699 clears the rows
-- that predate this check, and 20261102048700 validates it.
SET lock_timeout = '5s';

-- supersedes: public.flag_group_keyring_rotation(uuid) introduced 20261102030500
CREATE OR REPLACE FUNCTION public.flag_group_keyring_rotation(p_group_id uuid)
RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.groups g
  SET rotation_required_at = now()
  WHERE g.id = p_group_id
    AND g.current_epoch IS NOT NULL
    AND g.dm_closed_at IS NULL;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  PERFORM realtime.send(
    jsonb_build_object('group_id', p_group_id),
    'keyring',
    'group:' || p_group_id::text,
    true
  );

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', p_group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id AND gm.status = 'invited';
END;
$$;

REVOKE ALL ON FUNCTION public.flag_group_keyring_rotation(uuid)
  FROM PUBLIC, anon, authenticated;

-- supersedes: public.revoke_device(uuid, bytea, bytea, bytea, integer) introduced 20261102031100
CREATE OR REPLACE FUNCTION public.revoke_device(
  p_device_id uuid,
  p_identity_public_key bytea,
  p_encryption_public_key bytea,
  p_endorsement bytea,
  p_expected_generation integer
) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_session_id uuid;
  v_current_session uuid;
  v_revoked_at timestamptz;
  v_groups uuid[];
  v_flagged uuid[];
  v_group_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_device_id IS NULL
     OR p_identity_public_key IS NULL OR octet_length(p_identity_public_key) <> 32
     OR p_encryption_public_key IS NULL OR octet_length(p_encryption_public_key) <> 32
     OR p_endorsement IS NULL OR octet_length(p_endorsement) <> 64
     OR p_expected_generation IS NULL OR p_expected_generation < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT COALESCE(array_agg(g.id ORDER BY g.id), ARRAY[]::uuid[]) INTO v_groups
  FROM public.groups g
  WHERE EXISTS (
    SELECT 1 FROM public.group_members gm
    WHERE gm.group_id = g.id AND gm.user_id = v_actor
      AND gm.status IN ('invited', 'accepted')
  );

  FOREACH v_group_id IN ARRAY v_groups LOOP
    PERFORM public.lock_group(v_group_id);
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM public.assert_live_device_session(v_actor);

  SELECT d.session_id, d.revoked_at INTO v_session_id, v_revoked_at
  FROM public.account_devices d
  WHERE d.id = p_device_id AND d.user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'device_not_found';
  END IF;

  v_current_session := (auth.jwt() ->> 'session_id')::uuid;
  IF v_session_id IS NOT NULL AND v_session_id = v_current_session THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  IF v_revoked_at IS NOT NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_expected_generation
      AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  UPDATE public.account_keys SET superseded_at = now()
  WHERE user_id = v_actor AND superseded_at IS NULL;

  INSERT INTO public.account_keys (user_id, generation, identity_public_key, encryption_public_key, endorsement)
  VALUES (v_actor, p_expected_generation + 1, p_identity_public_key, p_encryption_public_key, p_endorsement);

  IF v_session_id IS NOT NULL THEN
    DELETE FROM auth.sessions WHERE id = v_session_id;
  END IF;

  UPDATE public.account_devices SET revoked_at = now()
  WHERE id = p_device_id AND user_id = v_actor;

  SELECT COALESCE(array_agg(g.id ORDER BY g.id), ARRAY[]::uuid[]) INTO v_flagged
  FROM public.groups g
  WHERE g.id = ANY(v_groups) AND g.current_epoch IS NOT NULL AND g.dm_closed_at IS NULL;

  UPDATE public.groups SET rotation_required_at = now()
  WHERE id = ANY(v_flagged);

  PERFORM realtime.send(
    jsonb_build_object('group_id', flagged_group_id),
    'keyring',
    'group:' || flagged_group_id::text,
    true
  )
  FROM unnest(v_flagged) AS flagged_group_id;

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', gm.group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = ANY(v_flagged) AND gm.status = 'invited';
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer)
  TO authenticated;

-- supersedes: public.delete_account(uuid) introduced 20261102048100
CREATE OR REPLACE FUNCTION public.delete_account(p_user_id uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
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
        avatar_url = NULL, pix_ct = NULL, pix_key_type = NULL, pix_key_hint = NULL, pix_key_encrypted = NULL,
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
  DELETE FROM guest_credentials.claim_tokens WHERE created_by = p_user_id;
  DELETE FROM public.push_subscriptions WHERE user_id = p_user_id;
  DELETE FROM public.conversation_reads WHERE user_id = p_user_id;
  DELETE FROM public.vendor_charges WHERE user_id = p_user_id;
  DELETE FROM public.rate_limit_counters WHERE subject = p_user_id::text;
  DELETE FROM public.keyring_wraps WHERE recipient_id = p_user_id;
  DELETE FROM public.account_key_backups WHERE user_id = p_user_id;
  DELETE FROM public.device_approval_requests WHERE user_id = p_user_id;
  DELETE FROM public.account_devices WHERE user_id = p_user_id;

  UPDATE public.guests SET display_name = 'Conta excluída' WHERE claimed_by = p_user_id;
  UPDATE public.expense_versions v
  SET payload = jsonb_set(v.payload, '{participants}', (
    SELECT jsonb_agg(
      CASE WHEN g.id IS NOT NULL
        THEN p.value || jsonb_build_object('displayName', 'Conta excluída')
        ELSE p.value
      END ORDER BY p.ordinality)
    FROM jsonb_array_elements(v.payload->'participants') WITH ORDINALITY AS p(value, ordinality)
    LEFT JOIN public.guests g
      ON p.value->>'kind' = 'guest' AND g.id = (p.value->>'guestId')::uuid AND g.claimed_by = p_user_id
  ))
  WHERE v.expense_id IN (SELECT expense_id FROM public.guests WHERE claimed_by = p_user_id);
  UPDATE public.group_events
  SET payload = jsonb_set(payload, '{displayName}', to_jsonb('Conta excluída'::text))
  WHERE kind = 'guest_claimed' AND subject_user_id = p_user_id AND payload ? 'displayName';
  UPDATE public.group_events SET notified_at = now()
  WHERE actor_id = p_user_id AND notified_at IS NULL;
  DELETE FROM public.user_blocks WHERE blocker_id = p_user_id OR blocked_id = p_user_id;
  DELETE FROM public.dm_opt_outs WHERE user_id = p_user_id OR other_user_id = p_user_id;

  DELETE FROM guest_credentials.assignment_room_members m
  USING public.assignment_room_participants p
  WHERE m.room_id = p.room_id AND m.participant_id = p.id AND p.user_id = p_user_id;

  WITH removed AS (
    DELETE FROM public.assignment_room_claims c
    USING public.assignment_room_participants p, public.assignment_rooms r
    WHERE c.room_id = p.room_id AND c.participant_id = p.id
      AND r.id = c.room_id AND r.status <> 'finalized' AND p.user_id = p_user_id
    RETURNING c.room_id, c.item_id
  )
  UPDATE public.assignment_room_items i SET revision = i.revision + 1
  WHERE EXISTS (SELECT 1 FROM removed x WHERE x.room_id = i.room_id AND x.item_id = i.id);

  UPDATE public.assignment_room_participants
  SET display_name = 'Conta excluída', removed_at = COALESCE(removed_at, now())
  WHERE user_id = p_user_id;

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

  DELETE FROM realtime.messages
  WHERE inserted_at < now() AND payload::text LIKE '%' || p_user_id::text || '%';

  FOREACH v_group_id IN ARRAY v_groups LOOP
    PERFORM public.broadcast_user(gm.user_id, v_group_id)
    FROM public.group_members gm WHERE gm.group_id = v_group_id;
    PERFORM realtime.send(jsonb_build_object('group_id', v_group_id),
      'chat_activity', 'group:' || v_group_id::text, true);
  END LOOP;
  RETURN jsonb_build_object('userId', p_user_id, 'deletedAt', to_jsonb(v_deleted_at));
END;
$$;

REVOKE ALL ON FUNCTION public.delete_account(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_account(uuid) TO service_role;

-- supersedes: public.decline_invitation(uuid) introduced 20261102048600
CREATE OR REPLACE FUNCTION public.decline_invitation(p_group_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
  v_status public.member_status;
  v_invited_by uuid;
  v_kind public.group_kind;
  v_other_user uuid;
  v_ledger_version bigint;
  v_has_money boolean;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = p_group_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  SELECT status, invited_by INTO v_status, v_invited_by FROM public.group_members
  WHERE group_id = p_group_id AND user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND OR v_status <> 'invited' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_invited';
  END IF;

  SELECT kind, ledger_version,
         CASE WHEN dm_user_a = v_actor THEN dm_user_b ELSE dm_user_a END
    INTO v_kind, v_ledger_version, v_other_user
  FROM public.groups WHERE id = p_group_id;

  IF v_kind = 'dm' THEN
    INSERT INTO public.dm_opt_outs (user_id, other_user_id)
    VALUES (v_actor, v_other_user)
    ON CONFLICT DO NOTHING;

    v_has_money := EXISTS (SELECT 1 FROM public.ledger_expenses WHERE group_id = p_group_id)
      OR EXISTS (SELECT 1 FROM public.ledger_settlements WHERE group_id = p_group_id)
      OR EXISTS (SELECT 1 FROM public.expenses WHERE group_id = p_group_id)
      OR EXISTS (SELECT 1 FROM public.settlements WHERE group_id = p_group_id);

    IF NOT v_has_money THEN
      IF v_invited_by IS NOT NULL THEN
        PERFORM public.broadcast_user(v_invited_by, p_group_id);
      END IF;
      DELETE FROM public.groups WHERE id = p_group_id;
      RETURN jsonb_build_object(
        'groupId', p_group_id, 'ledgerVersion', v_ledger_version, 'eventId', NULL::bigint
      );
    END IF;
  END IF;

  DELETE FROM public.group_members WHERE group_id = p_group_id AND user_id = v_actor;

  INSERT INTO public.group_member_departures (group_id, user_id, departed_at)
  VALUES (p_group_id, v_actor, now())
  ON CONFLICT (group_id, user_id) DO UPDATE SET departed_at = EXCLUDED.departed_at;

  DELETE FROM public.keyring_wraps WHERE group_id = p_group_id AND recipient_id = v_actor;

  UPDATE public.group_invite_links
  SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND created_by = v_actor AND (is_active OR sealed_keyring IS NOT NULL);

  UPDATE guest_credentials.ledger_claim_tokens t
  SET revoked_at = clock_timestamp(), sealed_keyring = NULL, sealed_preview = NULL
  FROM public.ledger_guests g
  WHERE t.guest_id = g.id
    AND g.group_id = p_group_id
    AND t.revoked_at IS NULL
    AND (t.created_by = v_actor OR v_kind = 'dm');

  IF v_kind = 'dm' THEN
    UPDATE public.groups SET dm_closed_at = now(), rotation_required_at = NULL WHERE id = p_group_id;
  ELSE
    PERFORM public.flag_group_keyring_rotation(p_group_id);
  END IF;

  SELECT ledger_version INTO v_ledger_version FROM public.groups WHERE id = p_group_id;

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, NULL::bigint);
  IF v_invited_by IS NOT NULL THEN
    PERFORM public.broadcast_user(v_invited_by, p_group_id);
  END IF;

  RETURN jsonb_build_object(
    'groupId', p_group_id, 'ledgerVersion', v_ledger_version, 'eventId', NULL::bigint
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.decline_invitation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decline_invitation(uuid) TO service_role, authenticated;

ALTER TABLE public.groups
  ADD CONSTRAINT groups_closed_dm_unflagged
  CHECK (dm_closed_at IS NULL OR rotation_required_at IS NULL)
  NOT VALID;
