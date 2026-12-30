SET lock_timeout = '5s';

-- The digest of every token a link was issued under. The app makes a link's token, and a link that is replaced, or
-- whose group is deleted, gives its token up. Without this, whoever kept the old link could issue a link of their
-- own under the same token, and the old message would open in their group. Rows outlive the guest and the group.
CREATE TABLE guest_credentials.used_link_tokens (
  token_digest bytea PRIMARY KEY CHECK (octet_length(token_digest) = 32)
);

ALTER TABLE guest_credentials.used_link_tokens OWNER TO postgres;
ALTER TABLE guest_credentials.used_link_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE guest_credentials.used_link_tokens FROM PUBLIC, anon, authenticated, service_role;

-- A short invite link is /join/<code>#<secret>. The app makes both the link's token and the key that opens
-- the group out of the secret, which never reaches the server. The code is the first eight characters of the
-- token: enough to find the invite and draw its page, and not enough to join, which takes the whole token.
CREATE UNIQUE INDEX group_invite_links_code_key ON public.group_invite_links (left(token, 8));

CREATE OR REPLACE FUNCTION public.preview_invite_link(p_token text, p_preview_version smallint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_link RECORD;
  v_group RECORD;
  v_creator_name text;
  v_member_count integer;
  v_invalid jsonb;
BEGIN
  v_invalid := jsonb_build_object(
    'memberCount', NULL,
    'creatorName', NULL,
    'valid', false,
    'groupId', NULL,
    'currentEpoch', NULL,
    'sealedKeyring', NULL,
    'profilePreview', NULL
  );

  IF p_token IS NULL OR p_preview_version IS DISTINCT FROM 1 THEN
    RETURN v_invalid;
  END IF;

  SELECT * INTO v_link FROM public.group_invite_links
  WHERE left(token, 8) = left(p_token, 8) AND (token = p_token OR length(p_token) = 8);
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

  IF v_group.current_epoch IS NULL
     OR v_link.sealed_keyring IS NULL
     OR v_link.profile_preview_ct IS NULL
     OR v_link.profile_preview_epoch IS NULL
     OR v_link.profile_preview_revision IS NULL THEN
    RETURN v_invalid;
  END IF;

  SELECT name INTO v_creator_name FROM public.users WHERE id = v_link.created_by;
  SELECT count(*)::integer INTO v_member_count
  FROM public.group_members
  WHERE group_id = v_link.group_id AND status = 'accepted';

  RETURN jsonb_build_object(
    'memberCount', v_member_count,
    'creatorName', v_creator_name,
    'valid', true,
    'groupId', v_link.group_id,
    'currentEpoch', v_group.current_epoch,
    'sealedKeyring', v_link.sealed_keyring,
    'profilePreview', jsonb_build_object(
      'epoch', v_link.profile_preview_epoch,
      'revision', v_link.profile_preview_revision,
      'ct', v_link.profile_preview_ct
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.preview_invite_link(text, smallint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.preview_invite_link(text, smallint) TO anon, authenticated;

-- Installed apps keep calling the signature without p_token, which makes its own token. Its body is the one before,
-- and it also records the token. A group's token is recorded by its code, so neither can be used again.
CREATE OR REPLACE FUNCTION public.create_invite_link(p_group_id uuid, p_sealed_keyring bytea, p_profile_preview_ct bytea, p_profile_epoch integer, p_profile_revision integer, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_max_uses integer DEFAULT NULL::integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_kind public.group_kind;
  v_current_epoch integer;
  v_rotation_required_at timestamptz;
  v_profile_revision integer;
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

  SELECT kind, current_epoch, rotation_required_at, profile_revision
  INTO v_kind, v_current_epoch, v_rotation_required_at, v_profile_revision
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

  IF p_profile_preview_ct IS NULL
     OR octet_length(p_profile_preview_ct) NOT BETWEEN 29 AND 184320
     OR p_profile_epoch IS NULL OR p_profile_epoch < 1
     OR p_profile_revision IS NULL OR p_profile_revision < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_rotation_required_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;

  IF p_profile_epoch <> v_current_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;

  IF v_profile_revision IS DISTINCT FROM p_profile_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
  WHERE group_id = p_group_id AND (is_active OR sealed_keyring IS NOT NULL);

  v_token := rtrim(translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_'), '=');
  INSERT INTO guest_credentials.used_link_tokens (token_digest)
  VALUES (extensions.digest(convert_to(left(v_token, 8), 'utf8'), 'sha256'));

  INSERT INTO public.group_invite_links (
    group_id, token, created_by, is_active, expires_at, max_uses, sealed_keyring,
    profile_preview_ct, profile_preview_epoch, profile_preview_revision
  )
  VALUES (p_group_id, v_token, v_actor, true, p_expires_at, p_max_uses, p_sealed_keyring,
    p_profile_preview_ct, p_profile_epoch, p_profile_revision)
  RETURNING token, expires_at, max_uses INTO v_token, v_expires_at, v_max_uses;

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'token', v_token,
    'expiresAt', to_jsonb(v_expires_at),
    'maxUses', v_max_uses
  );
END;
$$;

ALTER FUNCTION public.create_invite_link(uuid, bytea, bytea, integer, integer, timestamp with time zone, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_invite_link(uuid, bytea, bytea, integer, integer, timestamp with time zone, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_invite_link(uuid, bytea, bytea, integer, integer, timestamp with time zone, integer) TO authenticated;

CREATE FUNCTION public.create_invite_link(p_group_id uuid, p_sealed_keyring bytea, p_profile_preview_ct bytea, p_profile_epoch integer, p_profile_revision integer, p_token text, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_max_uses integer DEFAULT NULL::integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor uuid;
  v_kind public.group_kind;
  v_current_epoch integer;
  v_rotation_required_at timestamptz;
  v_profile_revision integer;
  v_expires_at timestamptz;
  v_max_uses integer;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT kind, current_epoch, rotation_required_at, profile_revision
  INTO v_kind, v_current_epoch, v_rotation_required_at, v_profile_revision
  FROM public.groups WHERE id = p_group_id;
  IF v_kind = 'dm' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_operation';
  END IF;

  IF p_token IS NULL OR p_token !~ '^[A-Za-z0-9_-]{32}$' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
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

  IF p_profile_preview_ct IS NULL
     OR octet_length(p_profile_preview_ct) NOT BETWEEN 29 AND 184320
     OR p_profile_epoch IS NULL OR p_profile_epoch < 1
     OR p_profile_revision IS NULL OR p_profile_revision < 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF v_rotation_required_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;

  IF p_profile_epoch <> v_current_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;

  IF v_profile_revision IS DISTINCT FROM p_profile_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_version';
  END IF;

  -- The same request again, after its answer was lost: the link it made is still the live one.
  SELECT expires_at, max_uses INTO v_expires_at, v_max_uses FROM public.group_invite_links
  WHERE group_id = p_group_id AND token = p_token AND created_by = v_actor AND is_active
    AND sealed_keyring = p_sealed_keyring AND profile_preview_ct = p_profile_preview_ct
    AND expires_at IS NOT DISTINCT FROM p_expires_at AND max_uses IS NOT DISTINCT FROM p_max_uses;

  IF NOT FOUND THEN
    -- The primary key decides between two calls with one token: the second waits for the first, then inserts nothing.
    INSERT INTO guest_credentials.used_link_tokens (token_digest)
    VALUES (extensions.digest(convert_to(left(p_token, 8), 'utf8'), 'sha256'))
    ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    UPDATE public.group_invite_links SET is_active = false, sealed_keyring = NULL
    WHERE group_id = p_group_id AND (is_active OR sealed_keyring IS NOT NULL);

    INSERT INTO public.group_invite_links (
      group_id, token, created_by, is_active, expires_at, max_uses, sealed_keyring,
      profile_preview_ct, profile_preview_epoch, profile_preview_revision
    )
    VALUES (p_group_id, p_token, v_actor, true, p_expires_at, p_max_uses, p_sealed_keyring,
      p_profile_preview_ct, p_profile_epoch, p_profile_revision)
    RETURNING expires_at, max_uses INTO v_expires_at, v_max_uses;
  END IF;

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'token', p_token,
    'expiresAt', to_jsonb(v_expires_at),
    'maxUses', v_max_uses
  );
END;
$$;

ALTER FUNCTION public.create_invite_link(uuid, bytea, bytea, integer, integer, text, timestamp with time zone, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_invite_link(uuid, bytea, bytea, integer, integer, text, timestamp with time zone, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_invite_link(uuid, bytea, bytea, integer, integer, text, timestamp with time zone, integer) TO authenticated;
