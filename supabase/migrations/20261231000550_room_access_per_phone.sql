SET lock_timeout = '5s';

-- Each signed-in phone gets its own access to a room. The functions below conflict on the key that this
-- replaces, so both change in one transaction.
ALTER TABLE guest_credentials.assignment_room_members
  ADD COLUMN session_id uuid,
  DROP CONSTRAINT assignment_room_members_pkey,
  DROP CONSTRAINT assignment_room_members_token_digest_key,
  ADD CONSTRAINT assignment_room_members_pkey PRIMARY KEY (token_digest);

CREATE UNIQUE INDEX assignment_room_members_phone_idx
  ON guest_credentials.assignment_room_members (room_id, participant_id, session_id) NULLS NOT DISTINCT;

CREATE OR REPLACE FUNCTION public.enter_group_assignment_room(p_room_id uuid, p_member_token text, p_participant_id uuid, p_person_ct bytea) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid;
  v_session_id uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_participant public.assignment_room_participants%ROWTYPE;
  v_member guest_credentials.assignment_room_members%ROWTYPE;
  v_member_digest bytea;
  v_kind text;
  v_group_id uuid;
  v_active_count integer;
  v_next_ordinal integer;
BEGIN
  IF p_room_id IS NULL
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

  v_actor := public.current_user_id();
  v_member_digest := extensions.digest(convert_to(p_member_token, 'UTF8'), 'sha256');

  SELECT group_target->>'kind', (group_target->>'groupId')::uuid
    INTO v_kind, v_group_id
  FROM public.assignment_rooms
  WHERE id = p_room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_not_found';
  END IF;
  IF v_kind IS DISTINCT FROM 'existing' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = v_group_id FOR SHARE;

  -- Disconnecting a phone takes this lock before ending its access, so a phone on its way out cannot leave
  -- with a new one.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM public.assert_live_device_session(v_actor);
  v_session_id := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT public.is_member(v_group_id, v_actor) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  SELECT m.* INTO v_member
  FROM guest_credentials.assignment_room_members m
  JOIN public.assignment_room_participants p
    ON p.room_id = m.room_id AND p.id = m.participant_id
  WHERE m.room_id = p_room_id
    AND m.token_digest = v_member_digest
    AND p.user_id = v_actor
  FOR UPDATE OF m, p;
  IF FOUND THEN
    SELECT * INTO v_participant
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id AND id = v_member.participant_id
    FOR UPDATE;
    IF v_room.status = 'cancelled'
       OR v_member.revoked_at IS NOT NULL
       OR v_member.expires_at <= clock_timestamp()
       OR v_participant.removed_at IS NOT NULL
    THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;
    RETURN public.sealed_assignment_room_snapshot(p_room_id, v_participant.id, v_actor = v_room.host_user_id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM guest_credentials.assignment_room_members
    WHERE token_digest = v_member_digest
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT * INTO v_participant
  FROM public.assignment_room_participants
  WHERE room_id = p_room_id AND user_id = v_actor AND removed_at IS NULL
  FOR UPDATE;
  IF FOUND THEN
    IF v_room.status = 'cancelled' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
    END IF;
    SELECT * INTO v_member
    FROM guest_credentials.assignment_room_members
    WHERE room_id = p_room_id AND participant_id = v_participant.id
      AND session_id IS NOT DISTINCT FROM v_session_id
    FOR UPDATE;
    IF FOUND AND v_member.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
    END IF;

    INSERT INTO guest_credentials.assignment_room_members (
      room_id, participant_id, session_id, token_digest, expires_at, revoked_at
    ) VALUES (
      p_room_id, v_participant.id, v_session_id, v_member_digest,
      clock_timestamp() + interval '30 days', NULL
    )
    ON CONFLICT (room_id, participant_id, session_id) DO UPDATE
    SET token_digest = EXCLUDED.token_digest,
        expires_at = EXCLUDED.expires_at,
        revoked_at = NULL;

    RETURN public.sealed_assignment_room_snapshot(p_room_id, v_participant.id, v_actor = v_room.host_user_id);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.assignment_room_participants
    WHERE room_id = p_room_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  IF v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_cancelled';
  END IF;
  IF v_room.status <> 'open' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'room_closed';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, v_room.host_user_id);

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
    room_id, participant_id, session_id, token_digest, expires_at
  ) VALUES (
    p_room_id, v_participant.id, v_session_id, v_member_digest,
    clock_timestamp() + interval '30 days'
  );

  UPDATE public.assignment_rooms
  SET revision = revision + 1
  WHERE id = p_room_id;
  PERFORM public.broadcast_assignment_room(p_room_id);
  RETURN public.sealed_assignment_room_snapshot(p_room_id, v_participant.id, false);
END;
$_$;

ALTER FUNCTION public.enter_group_assignment_room(uuid, text, uuid, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enter_group_assignment_room(uuid, text, uuid, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enter_group_assignment_room(uuid, text, uuid, bytea) FROM anon;
GRANT EXECUTE ON FUNCTION public.enter_group_assignment_room(uuid, text, uuid, bytea) TO authenticated;

CREATE OR REPLACE FUNCTION public.join_assignment_room(p_room_id uuid, p_join_token text, p_member_token text, p_participant_id uuid, p_person_ct bytea) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := auth.uid();
  v_session_id uuid;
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

  IF v_actor IS NOT NULL THEN
    -- Disconnecting a phone takes this lock before ending its access, so a phone on its way out cannot leave
    -- with a new one.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
    PERFORM public.assert_live_device_session(v_actor);
    v_session_id := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  END IF;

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
        AND session_id IS NOT DISTINCT FROM v_session_id
      FOR UPDATE;
      IF FOUND AND v_member.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
      END IF;

      INSERT INTO guest_credentials.assignment_room_members (
        room_id, participant_id, session_id, token_digest, expires_at, revoked_at
      ) VALUES (
        p_room_id, v_participant.id, v_session_id, v_member_digest,
        clock_timestamp() + interval '30 days', NULL
      )
      ON CONFLICT (room_id, participant_id, session_id) DO UPDATE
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
      room_id, participant_id, session_id, token_digest, expires_at
    ) VALUES (
      p_room_id, v_participant.id, v_session_id, v_member_digest,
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

ALTER FUNCTION public.join_assignment_room(uuid, text, text, uuid, bytea) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.join_assignment_room(uuid, text, text, uuid, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_assignment_room(uuid, text, text, uuid, bytea) TO anon;
GRANT EXECUTE ON FUNCTION public.join_assignment_room(uuid, text, text, uuid, bytea) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_assignment_room(uuid, text, text, uuid, bytea) TO service_role;

CREATE OR REPLACE FUNCTION public.refresh_assignment_room_member(p_room_id uuid, p_member_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'guest_credentials', 'pg_temp'
    AS $_$
DECLARE
  v_actor uuid := auth.uid();
  v_session_id uuid := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  v_room public.assignment_rooms%ROWTYPE;
  v_participant_id uuid;
  v_other_sign_in boolean;
  v_member_digest bytea;
BEGIN
  IF p_room_id IS NULL
     OR p_member_token IS NULL
     OR p_member_token !~ '^armm1_[A-Za-z0-9_-]{43}$'
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;
  v_member_digest := extensions.digest(convert_to(p_member_token, 'UTF8'), 'sha256');

  IF v_actor IS NOT NULL THEN
    -- Disconnecting a phone takes this lock before ending its access, so it cannot miss the sign-in set below.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  END IF;

  SELECT * INTO v_room
  FROM public.assignment_rooms
  WHERE id = p_room_id
  FOR UPDATE;
  IF NOT FOUND OR v_room.status = 'cancelled' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  SELECT m.participant_id, p.user_id = v_actor AND m.session_id IS DISTINCT FROM v_session_id
  INTO v_participant_id, v_other_sign_in
  FROM guest_credentials.assignment_room_members m
  JOIN public.assignment_room_participants p
    ON p.room_id = m.room_id AND p.id = m.participant_id
  WHERE m.room_id = p_room_id
    AND m.token_digest = v_member_digest
    AND m.revoked_at IS NULL
    AND m.expires_at > clock_timestamp()
    AND p.removed_at IS NULL
  FOR UPDATE OF m, p;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_token';
  END IF;

  UPDATE guest_credentials.assignment_room_members
  SET expires_at = clock_timestamp() + interval '30 days'
  WHERE token_digest = v_member_digest;

  -- The phone that opens the room holds this access: one given before phones were told apart, or one it kept
  -- while the person signed in again. A sign-in that has ended takes over nothing.
  IF v_other_sign_in AND EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = v_session_id) THEN
    UPDATE guest_credentials.assignment_room_members
    SET session_id = v_session_id
    WHERE token_digest = v_member_digest
      AND NOT EXISTS (
        SELECT 1 FROM guest_credentials.assignment_room_members own
        WHERE own.room_id = p_room_id AND own.participant_id = v_participant_id
          AND own.session_id = v_session_id
      );
  END IF;

  RETURN public.assignment_room_view(
    p_room_id,
    v_participant_id,
    v_actor IS NOT NULL AND v_actor = v_room.host_user_id
  );
END;
$_$;

ALTER FUNCTION public.refresh_assignment_room_member(uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.refresh_assignment_room_member(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.refresh_assignment_room_member(uuid, text) TO anon;
GRANT EXECUTE ON FUNCTION public.refresh_assignment_room_member(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_assignment_room_member(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.revoke_device(p_device_id uuid, p_identity_public_key bytea, p_encryption_public_key bytea, p_endorsement bytea, p_expected_generation integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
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

  -- Its sign-in is gone by now. Access without a live sign-in may be this phone's, so it ends too. The rows
  -- stay, because finalize_assignment_room reads them as proof that the person entered the room.
  UPDATE guest_credentials.assignment_room_members m
  SET revoked_at = clock_timestamp()
  FROM public.assignment_room_participants p
  WHERE p.room_id = m.room_id AND p.id = m.participant_id
    AND p.user_id = v_actor AND p.removed_at IS NULL
    AND m.revoked_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = m.session_id);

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

ALTER FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_device(uuid, bytea, bytea, bytea, integer) TO service_role;
