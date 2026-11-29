-- A link's sealed keyring is its only key material, so every path that retires a
-- link clears that blob in the same statement, under the group lock. Expiry has no
-- clock-driven job: an expired link keeps its blob until a preview of its token or a
-- group-wide retirement finds it. A link without a blob is never previewed.

-- supersedes: public.create_invite_link(uuid, bytea, timestamptz, integer) introduced 20261102030400
CREATE OR REPLACE FUNCTION public.create_invite_link(
  p_group_id uuid,
  p_sealed_keyring bytea,
  p_expires_at timestamptz DEFAULT NULL,
  p_max_uses integer DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_kind public.group_kind;
  v_current_epoch integer;
  v_rotation_required_at timestamptz;
  v_token text;
  v_expires_at timestamptz;
  v_max_uses integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT kind, current_epoch, rotation_required_at INTO v_kind, v_current_epoch, v_rotation_required_at
  FROM public.groups WHERE id = p_group_id;
  IF v_kind = 'dm' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  IF p_max_uses IS NOT NULL AND p_max_uses <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_current_epoch IS NULL OR p_sealed_keyring IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF octet_length(p_sealed_keyring) < 1 OR octet_length(p_sealed_keyring) > 65536 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_rotation_required_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;

  UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND (is_active OR sealed_keyring IS NOT NULL);

  v_token := rtrim(translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_'), '=');

  INSERT INTO public.group_invite_links (group_id, token, created_by, is_active, expires_at, max_uses, sealed_keyring)
  VALUES (p_group_id, v_token, v_actor, true, p_expires_at, p_max_uses, p_sealed_keyring)
  RETURNING token, expires_at, max_uses INTO v_token, v_expires_at, v_max_uses;

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'token', v_token,
    'expiresAt', to_jsonb(v_expires_at),
    'maxUses', v_max_uses
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_invite_link(uuid, bytea, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_invite_link(uuid, bytea, timestamptz, integer)
  TO authenticated;

-- supersedes: public.preview_invite_link(text) introduced 20261102030400
CREATE OR REPLACE FUNCTION public.preview_invite_link(p_token text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_link RECORD;
  v_group RECORD;
  v_creator_name text;
  v_member_count integer;
  v_invalid jsonb;
BEGIN
  v_invalid := jsonb_build_object(
    'groupName', NULL,
    'memberCount', NULL,
    'creatorName', NULL,
    'valid', false,
    'groupId', NULL,
    'currentEpoch', NULL,
    'sealedKeyring', NULL
  );

  IF p_token IS NULL THEN
    RETURN v_invalid;
  END IF;

  SELECT * INTO v_link FROM public.group_invite_links WHERE token = p_token;
  IF NOT FOUND THEN
    RETURN v_invalid;
  END IF;

  IF NOT (
    v_link.is_active
    AND (v_link.expires_at IS NULL OR v_link.expires_at > now())
    AND (v_link.max_uses IS NULL OR v_link.use_count < v_link.max_uses)
  ) THEN
    IF v_link.sealed_keyring IS NOT NULL THEN
      PERFORM public.lock_group(v_link.group_id);
      UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
      WHERE id = v_link.id AND sealed_keyring IS NOT NULL;
    END IF;
    RETURN v_invalid;
  END IF;

  SELECT * INTO v_group FROM public.groups WHERE id = v_link.group_id;
  IF NOT FOUND THEN
    RETURN v_invalid;
  END IF;

  IF v_group.current_epoch IS NULL OR v_link.sealed_keyring IS NULL THEN
    RETURN v_invalid;
  END IF;

  SELECT name INTO v_creator_name FROM public.users WHERE id = v_link.created_by;
  SELECT count(*)::integer INTO v_member_count
  FROM public.group_members
  WHERE group_id = v_link.group_id AND status = 'accepted';

  RETURN jsonb_build_object(
    'groupName', v_group.name,
    'memberCount', v_member_count,
    'creatorName', v_creator_name,
    'valid', true,
    'groupId', v_link.group_id,
    'currentEpoch', v_group.current_epoch,
    'sealedKeyring', v_link.sealed_keyring
  );
END;
$$;

REVOKE ALL ON FUNCTION public.preview_invite_link(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.preview_invite_link(text) TO anon, authenticated;

-- supersedes: public.deactivate_invite_link(uuid) introduced 20260914001100
CREATE OR REPLACE FUNCTION public.deactivate_invite_link(p_group_id uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND (is_active OR sealed_keyring IS NOT NULL);

  RETURN jsonb_build_object('groupId', p_group_id);
END;
$$;

REVOKE ALL ON FUNCTION public.deactivate_invite_link(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_invite_link(uuid) TO authenticated;
