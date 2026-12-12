SET lock_timeout = '5s';

CREATE FUNCTION public.list_account_key_backups() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  RETURN (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', b.id,
          'generation', b.generation,
          'credentialIdDigest', '\x' || encode(b.credential_id_digest, 'hex'),
          'sealedBundle', '\x' || encode(b.sealed_bundle, 'hex'),
          'createdAt', b.created_at
        ) ORDER BY b.created_at, b.id
      ),
      '[]'::jsonb
    )
    FROM public.account_key_backups b
    WHERE b.user_id = v_actor
      AND b.generation = (
        SELECT ak.generation
        FROM public.account_keys ak
        WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL
      )
  );
END;
$$;

CREATE FUNCTION public.delete_account_key_backup(p_id uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  DELETE FROM public.account_key_backups b
  WHERE b.id = p_id AND b.user_id = v_actor;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'backup_not_found';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.store_account_key_backup(
  p_generation integer,
  p_credential_id_digest bytea,
  p_sealed_bundle bytea
) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_active_generation integer;
  v_backup_id uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_generation IS NULL OR p_generation < 1
     OR p_credential_id_digest IS NULL OR octet_length(p_credential_id_digest) <> 32
     OR p_sealed_bundle IS NULL OR octet_length(p_sealed_bundle) < 1
     OR octet_length(p_sealed_bundle) > 1024 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_actor::text, 73110922));
  PERFORM public.assert_live_device_session(v_actor);

  SELECT ak.generation INTO v_active_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_account_keys';
  END IF;

  IF p_generation <> v_active_generation THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  DELETE FROM public.account_key_backups b
  WHERE b.user_id = v_actor AND b.generation <> v_active_generation;

  IF NOT EXISTS (
    SELECT 1 FROM public.account_key_backups b
    WHERE b.user_id = v_actor AND b.credential_id_digest = p_credential_id_digest
  )
     AND (
       SELECT count(*) FROM public.account_key_backups b
       WHERE b.user_id = v_actor
     ) >= 10 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'too_many_backups';
  END IF;

  INSERT INTO public.account_key_backups
    (user_id, generation, credential_id_digest, sealed_bundle)
  VALUES
    (v_actor, v_active_generation, p_credential_id_digest, p_sealed_bundle)
  ON CONFLICT (user_id, credential_id_digest) DO UPDATE
    SET generation = EXCLUDED.generation,
        sealed_bundle = EXCLUDED.sealed_bundle
  RETURNING id INTO v_backup_id;

  RETURN jsonb_build_object('id', v_backup_id);
END;
$$;

REVOKE ALL ON FUNCTION public.store_account_key_backup(integer, bytea, bytea)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.store_account_key_backup(integer, bytea, bytea)
  TO authenticated;

REVOKE ALL ON FUNCTION public.list_account_key_backups()
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.list_account_key_backups() TO authenticated;

REVOKE ALL ON FUNCTION public.delete_account_key_backup(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.delete_account_key_backup(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.store_account_key_backup(integer, bytea, bytea)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.store_account_key_backup(integer, bytea, bytea)
  TO authenticated;

REVOKE ALL ON FUNCTION public.store_account_key_backup(integer, bytea, bytea)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.store_account_key_backup(integer, bytea, bytea)
  TO authenticated;

REVOKE ALL ON FUNCTION public.store_account_key_backup(integer, bytea, bytea)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.store_account_key_backup(integer, bytea, bytea)
  TO authenticated;
