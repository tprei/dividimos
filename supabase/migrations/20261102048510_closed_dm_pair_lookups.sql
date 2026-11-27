-- supersedes: public.get_or_create_dm(uuid) introduced 20261001100500
CREATE OR REPLACE FUNCTION public.get_or_create_dm(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
  v_user_a uuid;
  v_user_b uuid;
  v_group_id uuid;
  v_ledger_version bigint;
  v_created boolean;
  v_event_id bigint;
  v_attempt integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_user_id AND u.onboarded AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, p_user_id);

  v_user_a := LEAST(v_actor, p_user_id);
  v_user_b := GREATEST(v_actor, p_user_id);

  SELECT id, ledger_version INTO v_group_id, v_ledger_version
  FROM public.groups
  WHERE kind = 'dm' AND dm_user_a = v_user_a AND dm_user_b = v_user_b AND dm_closed_at IS NULL
  FOR UPDATE;

  IF v_group_id IS NOT NULL THEN
    v_created := false;
  ELSE
    IF EXISTS (
      SELECT 1 FROM public.groups
      WHERE kind = 'dm' AND dm_user_a = v_user_a AND dm_user_b = v_user_b AND dm_closed_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'keyring_required';
    END IF;

    IF NOT public.increment_rate_limit('dm_creates', v_actor::text, 30, 3600) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_rate_limited';
    END IF;

    FOR v_attempt IN 1 .. 2 LOOP
      INSERT INTO public.groups (kind, name, creator_id, dm_user_a, dm_user_b)
      VALUES ('dm', '', v_actor, v_user_a, v_user_b)
      ON CONFLICT (dm_user_a, dm_user_b) WHERE kind = 'dm' AND dm_closed_at IS NULL DO NOTHING
      RETURNING id, ledger_version INTO v_group_id, v_ledger_version;

      IF v_group_id IS NOT NULL THEN
        v_created := true;
        EXIT;
      END IF;

      SELECT id, ledger_version INTO v_group_id, v_ledger_version
      FROM public.groups
      WHERE kind = 'dm' AND dm_user_a = v_user_a AND dm_user_b = v_user_b AND dm_closed_at IS NULL
      FOR UPDATE;

      IF v_group_id IS NOT NULL THEN
        v_created := false;
        EXIT;
      END IF;

      IF v_attempt = 2 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_not_found';
      END IF;
    END LOOP;
  END IF;

  PERFORM public.lock_group(v_group_id);

  IF EXISTS (
    SELECT 1 FROM public.dm_opt_outs
    WHERE user_id = p_user_id AND other_user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = v_group_id AND user_id IN (v_actor, p_user_id)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  IF v_created THEN
    INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
    VALUES (v_group_id, v_actor, 'accepted', now());

    INSERT INTO public.group_members (group_id, user_id, status, invited_by)
    VALUES (v_group_id, p_user_id, 'invited', v_actor);

    v_event_id := public.emit_event(
      v_group_id,
      'member_invited',
      v_actor,
      p_subject_user_id => p_user_id,
      p_payload => jsonb_build_object('userIds', jsonb_build_array(p_user_id))
    );

    PERFORM public.broadcast_user(p_user_id, v_group_id);
  END IF;

  DELETE FROM public.dm_opt_outs
  WHERE user_id = v_actor AND other_user_id = p_user_id;

  RETURN jsonb_build_object(
    'groupId', v_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id,
    'created', v_created
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_or_create_dm(p_user_id uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_dm(p_user_id uuid)
  TO service_role, authenticated;

-- supersedes: public.get_or_create_dm(uuid, jsonb, uuid) introduced 20261102030000
CREATE OR REPLACE FUNCTION public.get_or_create_dm(
  p_user_id uuid,
  p_wraps jsonb,
  p_group_id uuid DEFAULT NULL
) RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
  v_user_a uuid;
  v_user_b uuid;
  v_group_id uuid;
  v_ledger_version bigint;
  v_created boolean;
  v_event_id bigint;
  v_attempt integer;
  v_member_count integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_user_id AND u.onboarded AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, p_user_id);

  v_user_a := LEAST(v_actor, p_user_id);
  v_user_b := GREATEST(v_actor, p_user_id);

  SELECT id, ledger_version INTO v_group_id, v_ledger_version
  FROM public.groups
  WHERE kind = 'dm' AND dm_user_a = v_user_a AND dm_user_b = v_user_b AND dm_closed_at IS NULL
  FOR UPDATE;

  IF v_group_id IS NOT NULL THEN
    v_created := false;
  ELSE
    IF p_group_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'keyring_required';
    END IF;

    IF EXISTS (SELECT 1 FROM public.groups WHERE id = p_group_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    IF NOT public.increment_rate_limit('dm_creates', v_actor::text, 30, 3600) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_rate_limited';
    END IF;

    FOR v_attempt IN 1 .. 2 LOOP
      BEGIN
        INSERT INTO public.groups (id, kind, name, creator_id, dm_user_a, dm_user_b)
        VALUES (p_group_id, 'dm', '', v_actor, v_user_a, v_user_b)
        ON CONFLICT (dm_user_a, dm_user_b) WHERE kind = 'dm' AND dm_closed_at IS NULL DO NOTHING
        RETURNING id, ledger_version INTO v_group_id, v_ledger_version;
      EXCEPTION
        WHEN unique_violation THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END;

      IF v_group_id IS NOT NULL THEN
        v_created := true;
        EXIT;
      END IF;

      SELECT id, ledger_version INTO v_group_id, v_ledger_version
      FROM public.groups
      WHERE kind = 'dm' AND dm_user_a = v_user_a AND dm_user_b = v_user_b AND dm_closed_at IS NULL
      FOR UPDATE;

      IF v_group_id IS NOT NULL THEN
        v_created := false;
        EXIT;
      END IF;

      IF v_attempt = 2 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_not_found';
      END IF;
    END LOOP;
  END IF;

  PERFORM public.lock_group(v_group_id);

  IF EXISTS (
    SELECT 1 FROM public.dm_opt_outs
    WHERE user_id = p_user_id AND other_user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = v_group_id AND user_id IN (v_actor, p_user_id)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  IF v_created THEN
    INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
    VALUES (v_group_id, v_actor, 'accepted', now());

    INSERT INTO public.group_members (group_id, user_id, status, invited_by)
    VALUES (v_group_id, p_user_id, 'invited', v_actor);

    v_member_count := public.assert_keyring_wraps_complete(v_group_id, 1, p_wraps);

    INSERT INTO public.group_epochs (group_id, epoch, created_by)
    VALUES (v_group_id, 1, v_actor);

    UPDATE public.groups SET current_epoch = 1 WHERE id = v_group_id;

    IF public.store_keyring_wraps(v_group_id, v_actor, p_wraps) <> v_member_count THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
    END IF;

    v_event_id := public.emit_event(
      v_group_id,
      'member_invited',
      v_actor,
      p_subject_user_id => p_user_id,
      p_payload => jsonb_build_object('userIds', jsonb_build_array(p_user_id))
    );

    PERFORM public.broadcast_user(p_user_id, v_group_id);
  END IF;

  DELETE FROM public.dm_opt_outs
  WHERE user_id = v_actor AND other_user_id = p_user_id;

  RETURN jsonb_build_object(
    'groupId', v_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id,
    'created', v_created
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_or_create_dm(uuid, jsonb, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_dm(uuid, jsonb, uuid)
  TO service_role, authenticated;

-- supersedes: public.get_or_create_dm(uuid, jsonb, uuid, bytea, bytea, integer) introduced 20261102040100
CREATE OR REPLACE FUNCTION public.get_or_create_dm(
  p_user_id uuid,
  p_wraps jsonb,
  p_group_id uuid,
  p_commitment bytea,
  p_signature bytea,
  p_creator_generation integer
) RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
  v_user_a uuid;
  v_user_b uuid;
  v_group_id uuid;
  v_ledger_version bigint;
  v_created boolean;
  v_event_id bigint;
  v_attempt integer;
  v_member_count integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_user_id AND u.onboarded AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;

  PERFORM public.assert_user_contact_allowed(v_actor, p_user_id);

  v_user_a := LEAST(v_actor, p_user_id);
  v_user_b := GREATEST(v_actor, p_user_id);

  SELECT id, ledger_version INTO v_group_id, v_ledger_version
  FROM public.groups
  WHERE kind = 'dm' AND dm_user_a = v_user_a AND dm_user_b = v_user_b AND dm_closed_at IS NULL
  FOR UPDATE;

  IF v_group_id IS NOT NULL THEN
    v_created := false;
  ELSE
    IF p_group_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'keyring_required';
    END IF;

    IF EXISTS (SELECT 1 FROM public.groups WHERE id = p_group_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    PERFORM public.assert_epoch_proof_creator(v_actor, p_commitment, p_signature, p_creator_generation);

    IF NOT public.increment_rate_limit('dm_creates', v_actor::text, 30, 3600) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'dm_rate_limited';
    END IF;

    FOR v_attempt IN 1 .. 2 LOOP
      BEGIN
        INSERT INTO public.groups (id, kind, name, creator_id, dm_user_a, dm_user_b)
        VALUES (p_group_id, 'dm', '', v_actor, v_user_a, v_user_b)
        ON CONFLICT (dm_user_a, dm_user_b) WHERE kind = 'dm' AND dm_closed_at IS NULL DO NOTHING
        RETURNING id, ledger_version INTO v_group_id, v_ledger_version;
      EXCEPTION
        WHEN unique_violation THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END;

      IF v_group_id IS NOT NULL THEN
        v_created := true;
        EXIT;
      END IF;

      SELECT id, ledger_version INTO v_group_id, v_ledger_version
      FROM public.groups
      WHERE kind = 'dm' AND dm_user_a = v_user_a AND dm_user_b = v_user_b AND dm_closed_at IS NULL
      FOR UPDATE;

      IF v_group_id IS NOT NULL THEN
        v_created := false;
        EXIT;
      END IF;

      IF v_attempt = 2 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'group_not_found';
      END IF;
    END LOOP;
  END IF;

  PERFORM public.lock_group(v_group_id);

  IF EXISTS (
    SELECT 1 FROM public.dm_opt_outs
    WHERE user_id = p_user_id AND other_user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = v_group_id AND user_id IN (v_actor, p_user_id)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  IF v_created THEN
    INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
    VALUES (v_group_id, v_actor, 'accepted', now());

    INSERT INTO public.group_members (group_id, user_id, status, invited_by)
    VALUES (v_group_id, p_user_id, 'invited', v_actor);

    v_member_count := public.assert_keyring_wraps_complete(v_group_id, 1, p_wraps);

    INSERT INTO public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
    VALUES (v_group_id, 1, v_actor, p_commitment, p_signature, p_creator_generation);

    UPDATE public.groups SET current_epoch = 1 WHERE id = v_group_id;

    IF public.store_keyring_wraps(v_group_id, v_actor, p_wraps) <> v_member_count THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'incomplete_wraps';
    END IF;

    v_event_id := public.emit_event(
      v_group_id,
      'member_invited',
      v_actor,
      p_subject_user_id => p_user_id,
      p_payload => jsonb_build_object('userIds', jsonb_build_array(p_user_id))
    );

    PERFORM public.broadcast_user(p_user_id, v_group_id);
  END IF;

  DELETE FROM public.dm_opt_outs
  WHERE user_id = v_actor AND other_user_id = p_user_id;

  RETURN jsonb_build_object(
    'groupId', v_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id,
    'created', v_created
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_or_create_dm(uuid, jsonb, uuid, bytea, bytea, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_dm(uuid, jsonb, uuid, bytea, bytea, integer)
  TO service_role, authenticated;
