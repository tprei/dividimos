SET lock_timeout = '5s';

CREATE FUNCTION public.sealed_chat_message_json(p_message_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_out jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', m.id, 'clientId', m.client_id, 'groupId', m.group_id, 'senderId', m.sender_id,
    'createdAt', to_jsonb(m.created_at),
    'sender', COALESCE(public.ledger_user_profile_json(m.sender_id), 'null'::jsonb),
    'erased', m.erased_at IS NOT NULL, 'epoch', m.epoch, 'senderGeneration', m.sender_generation,
    'ct', to_jsonb(m.ct), 'commitment', to_jsonb(m.commitment), 'signature', to_jsonb(m.signature)
  ) INTO v_out
  FROM public.chat_messages m WHERE m.id = p_message_id;
  RETURN v_out;
END;
$$;

CREATE FUNCTION public.send_message(
  p_client_id uuid, p_group_id uuid, p_epoch integer, p_sender_generation integer,
  p_ct bytea, p_commitment bytea, p_signature bytea
) RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
  v_existing_id uuid; v_existing_sender uuid; v_existing_group uuid;
  v_existing_erased boolean; v_existing_epoch integer; v_existing_generation integer;
  v_existing_ct bytea; v_existing_commitment bytea; v_existing_signature bytea;
  v_rotation_required timestamptz; v_current_epoch integer;
  v_message_id uuid; v_created_at timestamptz;
  v_result jsonb; v_rec record;
BEGIN
  v_actor := public.current_user_id();

  IF p_client_id IS NULL OR p_group_id IS NULL
     OR p_epoch IS NULL OR p_epoch < 1
     OR p_sender_generation IS NULL OR p_sender_generation < 1
     OR p_ct IS NULL OR octet_length(p_ct) NOT BETWEEN 62 AND 8192
     OR p_commitment IS NULL OR octet_length(p_commitment) <> 32
     OR p_signature IS NULL OR octet_length(p_signature) <> 64 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT id, sender_id, group_id, erased_at IS NOT NULL,
         epoch, sender_generation, ct, commitment, signature
  INTO v_existing_id, v_existing_sender, v_existing_group, v_existing_erased,
       v_existing_epoch, v_existing_generation, v_existing_ct,
       v_existing_commitment, v_existing_signature
  FROM public.chat_messages WHERE client_id = p_client_id;

  IF FOUND THEN
    IF v_existing_sender <> v_actor OR v_existing_group <> p_group_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_existing_erased THEN
      RETURN public.sealed_chat_message_json(v_existing_id);
    END IF;
    IF v_existing_epoch IS DISTINCT FROM p_epoch
       OR v_existing_generation IS DISTINCT FROM p_sender_generation
       OR v_existing_ct IS DISTINCT FROM p_ct
       OR v_existing_commitment IS DISTINCT FROM p_commitment
       OR v_existing_signature IS DISTINCT FROM p_signature THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    RETURN public.sealed_chat_message_json(v_existing_id);
  END IF;

  PERFORM public.assert_dm_open(p_group_id);

  SELECT rotation_required_at, current_epoch INTO v_rotation_required, v_current_epoch
  FROM public.groups WHERE id = p_group_id;
  IF v_rotation_required IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'epoch_rotation_required';
  END IF;
  IF v_current_epoch IS NULL OR v_current_epoch <> p_epoch THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_epoch';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.account_keys ak
    WHERE ak.user_id = v_actor AND ak.generation = p_sender_generation AND ak.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'stale_account_key';
  END IF;

  IF NOT public.increment_rate_limit('chat_messages', v_actor::text || ':' || p_group_id::text, 30, 60) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_rate_limited';
  END IF;

  PERFORM public.assert_user_contact_allowed(
    v_actor,
    CASE WHEN g.dm_user_a = v_actor THEN g.dm_user_b ELSE g.dm_user_a END
  )
  FROM public.groups g
  WHERE g.id = p_group_id AND g.kind = 'dm';

  SELECT GREATEST(
    clock_timestamp(),
    COALESCE(max(created_at) + interval '1 microsecond', '-infinity'::timestamptz)
  )
  INTO v_created_at
  FROM public.chat_messages
  WHERE group_id = p_group_id;

  INSERT INTO public.chat_messages
    (client_id, group_id, sender_id, epoch, sender_generation, ct, commitment, signature, created_at)
  VALUES
    (p_client_id, p_group_id, v_actor, p_epoch, p_sender_generation, p_ct, p_commitment, p_signature, v_created_at)
  ON CONFLICT (client_id) DO NOTHING
  RETURNING id INTO v_message_id;

  IF v_message_id IS NULL THEN
    SELECT id, sender_id, group_id, erased_at IS NOT NULL,
           epoch, sender_generation, ct, commitment, signature
    INTO v_existing_id, v_existing_sender, v_existing_group, v_existing_erased,
         v_existing_epoch, v_existing_generation, v_existing_ct,
         v_existing_commitment, v_existing_signature
    FROM public.chat_messages WHERE client_id = p_client_id;
    IF v_existing_sender <> v_actor OR v_existing_group <> p_group_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    IF v_existing_erased THEN
      RETURN public.sealed_chat_message_json(v_existing_id);
    END IF;
    IF v_existing_epoch IS DISTINCT FROM p_epoch
       OR v_existing_generation IS DISTINCT FROM p_sender_generation
       OR v_existing_ct IS DISTINCT FROM p_ct
       OR v_existing_commitment IS DISTINCT FROM p_commitment
       OR v_existing_signature IS DISTINCT FROM p_signature THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
    RETURN public.sealed_chat_message_json(v_existing_id);
  END IF;

  v_result := public.sealed_chat_message_json(v_message_id);

  FOR v_rec IN
    SELECT gm.user_id FROM public.group_members gm
    WHERE gm.group_id = p_group_id AND gm.status = 'accepted'
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE b.blocker_id = gm.user_id AND b.blocked_id = v_actor
      )
    FOR SHARE OF gm
  LOOP
    PERFORM realtime.send(
      jsonb_build_object('group_id', p_group_id, 'message', v_result),
      'sealed_message',
      'user:' || v_rec.user_id::text,
      true
    );
  END LOOP;

  PERFORM realtime.send(
    jsonb_build_object('group_id', p_group_id),
    'chat_activity', 'group:' || p_group_id::text, true
  );

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.sealed_chat_message_json(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.send_message(uuid, uuid, integer, integer, bytea, bytea, bytea)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.send_message(uuid, uuid, integer, integer, bytea, bytea, bytea)
  TO authenticated;
