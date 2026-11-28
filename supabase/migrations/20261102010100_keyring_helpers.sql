-- Shared machinery for the key-directory RPCs: a generic user-topic broadcast
-- helper (the existing broadcast_user hardcodes the membership event) and the
-- service-role wrap writer shared by every keyring mutation. Wrap recipients
-- and epochs are validated here; WHO may deliver which wraps is enforced by
-- the caller-facing RPCs on top.

CREATE FUNCTION public.broadcast_user_event(p_user_id uuid, p_event text, p_payload jsonb)
RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM realtime.send(p_payload, p_event, 'user:' || p_user_id::text, true);
END;
$$;

REVOKE ALL ON FUNCTION public.broadcast_user_event(uuid, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.broadcast_user_event(uuid, text, jsonb) TO service_role;

CREATE FUNCTION public.store_keyring_wraps(p_group_id uuid, p_actor uuid, p_wraps jsonb)
RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_wrap jsonb;
  v_epoch integer;
  v_recipient uuid;
  v_generation integer;
  v_sealed_text text;
  v_sealed bytea;
  v_inserted integer := 0;
  v_row_count integer;
BEGIN
  IF p_group_id IS NULL OR p_actor IS NULL
     OR jsonb_typeof(p_wraps) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_wraps) > 1000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  FOR v_wrap IN SELECT * FROM jsonb_array_elements(p_wraps) LOOP
    BEGIN
      IF v_wrap IS NULL OR jsonb_typeof(v_wrap) <> 'object' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;
      v_epoch := v_wrap->>'epoch';
      v_recipient := v_wrap->>'recipientId';
      v_generation := v_wrap->>'recipientGeneration';
      v_sealed_text := v_wrap->>'sealed';

      IF v_epoch IS NULL OR v_epoch < 1
         OR v_recipient IS NULL
         OR v_generation IS NULL OR v_generation < 1
         OR v_sealed_text IS NULL OR v_sealed_text !~* '^\\x([0-9a-f]{2})+$' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
      END IF;

      v_sealed := decode(substr(v_sealed_text, 3), 'hex');
    EXCEPTION
      WHEN data_exception THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END;

    IF octet_length(v_sealed) < 1 OR octet_length(v_sealed) > 256 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.group_epochs ge
      WHERE ge.group_id = p_group_id AND ge.epoch = v_epoch
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.account_keys ak
      WHERE ak.user_id = v_recipient AND ak.generation = v_generation
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;

    INSERT INTO public.keyring_wraps (group_id, epoch, recipient_id, recipient_generation, sealed, created_by)
    VALUES (p_group_id, v_epoch, v_recipient, v_generation, v_sealed, p_actor)
    ON CONFLICT (group_id, epoch, recipient_id, recipient_generation) DO NOTHING;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    v_inserted := v_inserted + v_row_count;
  END LOOP;

  RETURN v_inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.store_keyring_wraps(uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_keyring_wraps(uuid, uuid, jsonb) TO service_role;
