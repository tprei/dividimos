SET lock_timeout = '5s';

CREATE FUNCTION public.get_group_profile_photo(p_group_id uuid, p_photo_id uuid) RETURNS text
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
BEGIN
  RETURN (
    SELECT E'\\x' || pg_catalog.encode(g.profile_photo_ct, 'hex')
    FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id
    WHERE gm.group_id = p_group_id AND gm.user_id = v_actor
      AND g.kind = 'group' AND g.profile_photo_id = p_photo_id
      AND NOT EXISTS (
        SELECT 1 FROM public.group_member_exclusions e
        WHERE e.group_id = gm.group_id AND e.user_id = v_actor
      )
      AND (
        gm.status = 'accepted'
        OR (
          gm.status = 'invited' AND gm.invited_by IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.user_blocks b
            WHERE (b.blocker_id = v_actor AND b.blocked_id IN (gm.invited_by, g.creator_id))
               OR (b.blocked_id = v_actor AND b.blocker_id IN (gm.invited_by, g.creator_id))
          )
        )
      )
  );
END;
$$;

CREATE FUNCTION public.set_group_avatar(
  p_group_id uuid,
  p_expected_profile_revision integer,
  p_profile_epoch integer,
  p_profile_ct bytea,
  p_photo_id uuid DEFAULT NULL,
  p_photo_ct bytea DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := public.current_user_id();
  v_kind public.group_kind;
  v_current_epoch integer;
  v_rotation_required boolean;
  v_profile_epoch integer;
  v_profile_revision integer;
  v_profile_ct bytea;
  v_profile_photo_id uuid;
  v_profile_photo_ct bytea;
  v_ledger_version bigint;
BEGIN
  IF p_group_id IS NULL
     OR p_expected_profile_revision IS NULL OR p_expected_profile_revision < 1
     OR p_profile_epoch IS NULL OR p_profile_epoch < 1
     OR p_profile_ct IS NULL
     OR octet_length(p_profile_ct) NOT BETWEEN 29 AND 1024
     OR (p_photo_id IS NULL) <> (p_photo_ct IS NULL)
     OR (p_photo_ct IS NOT NULL AND octet_length(p_photo_ct) NOT BETWEEN 29 AND 131100) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT kind, current_epoch, rotation_required_at IS NOT NULL,
         profile_epoch, profile_revision, profile_ct,
         profile_photo_id, profile_photo_ct, ledger_version
    INTO v_kind, v_current_epoch, v_rotation_required,
         v_profile_epoch, v_profile_revision, v_profile_ct,
         v_profile_photo_id, v_profile_photo_ct, v_ledger_version
  FROM public.groups WHERE id = p_group_id;

  IF v_kind = 'dm' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  IF v_profile_revision = p_expected_profile_revision + 1
     AND v_profile_ct IS NOT DISTINCT FROM p_profile_ct
     AND v_profile_epoch IS NOT DISTINCT FROM p_profile_epoch
     AND v_profile_photo_id IS NOT DISTINCT FROM p_photo_id
     AND v_profile_photo_ct IS NOT DISTINCT FROM p_photo_ct THEN
    RETURN jsonb_build_object(
      'groupId', p_group_id,
      'ledgerVersion', v_ledger_version,
      'profileRevision', v_profile_revision
    );
  END IF;

  IF v_rotation_required THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;

  IF v_current_epoch IS NULL OR v_current_epoch <> p_profile_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;

  IF v_profile_revision IS DISTINCT FROM p_expected_profile_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  UPDATE public.groups
  SET profile_ct = p_profile_ct,
      profile_epoch = p_profile_epoch,
      profile_revision = p_expected_profile_revision + 1,
      profile_photo_id = p_photo_id,
      profile_photo_ct = p_photo_ct,
      ledger_version = ledger_version + 1
  WHERE id = p_group_id
  RETURNING ledger_version, profile_revision INTO v_ledger_version, v_profile_revision;

  PERFORM public.broadcast_group(
    p_group_id,
    v_ledger_version,
    COALESCE((
      SELECT max(ev.id) FROM public.group_events ev WHERE ev.group_id = p_group_id
    ), 0)
  );

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'profileRevision', v_profile_revision
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_group_profile_photo(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.get_group_profile_photo(uuid, uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.set_group_avatar(uuid, integer, integer, bytea, uuid, bytea)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.set_group_avatar(uuid, integer, integer, bytea, uuid, bytea)
  TO authenticated;
