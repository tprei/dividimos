SET lock_timeout = '5s';

CREATE FUNCTION public.report_content(
  p_reporter_id uuid,
  p_target_user_id uuid,
  p_reason text,
  p_message_id uuid,
  p_details text,
  p_message_snapshot text,
  p_commitment bytea,
  p_ct_digest bytea
) RETURNS TABLE (
  report_id uuid,
  reason public.report_reason,
  details text,
  message_snapshot text,
  notified_at timestamptz,
  reporter_handle text,
  target_handle text,
  group_id uuid
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_group_id uuid;
  v_sender_id uuid;
  v_ct bytea;
  v_commitment bytea;
  v_report public.reports%ROWTYPE;
  v_reporter_deleted_at timestamptz;
  v_details text := NULLIF(btrim(p_details), '');
BEGIN
  IF p_reporter_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;

  IF p_message_id IS NOT NULL THEN
    SELECT g.id INTO v_group_id
    FROM public.chat_messages m JOIN public.groups g ON g.id = m.group_id
    WHERE m.id = p_message_id FOR UPDATE OF g;
  END IF;

  SELECT u.deleted_at INTO v_reporter_deleted_at
  FROM public.users u WHERE u.id = p_reporter_id FOR SHARE OF u;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;
  IF v_reporter_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'account_deleted';
  END IF;

  IF p_message_id IS NOT NULL THEN
    IF v_group_id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_not_found';
    END IF;
    PERFORM public.assert_member(v_group_id, p_reporter_id);
    SELECT m.sender_id, m.ct, m.commitment INTO v_sender_id, v_ct, v_commitment
    FROM public.chat_messages m
    WHERE m.id = p_message_id AND m.group_id = v_group_id
      AND m.erased_at IS NULL AND m.ct IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE b.blocker_id = p_reporter_id AND b.blocked_id = m.sender_id
      )
    FOR SHARE OF m;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_not_found';
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_target_user_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  IF p_target_user_id = p_reporter_id
     OR (p_message_id IS NOT NULL AND v_sender_id <> p_target_user_id)
     OR p_reason IS NULL
     OR p_reason NOT IN (
       'assedio', 'discurso_de_odio', 'ameaca_ou_violencia',
       'conteudo_sexual', 'golpe_ou_spam', 'outro'
     )
     OR length(v_details) > 1000
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF p_message_id IS NULL THEN
    IF p_message_snapshot IS NOT NULL OR p_commitment IS NOT NULL OR p_ct_digest IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  ELSE
    -- The service verifies the signed text opening; SQL binds it to the still-live row.
    IF p_message_snapshot IS NULL OR length(p_message_snapshot) NOT BETWEEN 1 AND 2000
       OR octet_length(p_commitment) IS DISTINCT FROM 32
       OR octet_length(p_ct_digest) IS DISTINCT FROM 32
       OR p_commitment IS DISTINCT FROM v_commitment
       OR p_ct_digest IS DISTINCT FROM extensions.digest(v_ct, 'sha256') THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
    END IF;
  END IF;

  INSERT INTO public.reports (
    reporter_id, target_user_id, message_id, group_id,
    reason, details, message_snapshot
  ) VALUES (
    p_reporter_id, p_target_user_id, p_message_id, v_group_id,
    p_reason::public.report_reason, v_details, p_message_snapshot
  ) ON CONFLICT DO NOTHING;

  SELECT r.* INTO v_report FROM public.reports r
  WHERE r.reporter_id = p_reporter_id AND r.target_user_id = p_target_user_id
    AND r.status = 'open'
    AND (
      (p_message_id IS NOT NULL AND r.message_id = p_message_id AND r.group_id = v_group_id)
      OR (p_message_id IS NULL AND r.message_id IS NULL)
    );
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'report_not_found';
  END IF;

  RETURN QUERY
  SELECT v_report.id, v_report.reason, v_report.details, v_report.message_snapshot,
         v_report.notified_at, reporter.handle, target.handle, v_report.group_id
  FROM public.users reporter
  JOIN public.users target ON target.id = v_report.target_user_id
  WHERE reporter.id = v_report.reporter_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.read_report_chat_binding(
  p_reporter_id uuid,
  p_target_user_id uuid,
  p_message_id uuid
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_reporter_deleted_at timestamptz;
  v_group_id uuid;
  v_sender_id uuid;
  v_live boolean;
  v_result jsonb;
BEGIN
  SELECT u.deleted_at INTO v_reporter_deleted_at FROM public.users u WHERE u.id = p_reporter_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'unauthenticated';
  END IF;
  IF v_reporter_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'account_deleted';
  END IF;

  SELECT m.group_id, m.sender_id, m.erased_at IS NULL AND m.ct IS NOT NULL
  INTO v_group_id, v_sender_id, v_live
  FROM public.chat_messages m WHERE m.id = p_message_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_not_found';
  END IF;
  IF NOT public.is_member(v_group_id, p_reporter_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;
  -- A block refuses only a first report; a stored one stays deliverable on retry.
  SELECT jsonb_build_object('kind', 'reported', 'report', jsonb_build_object(
    'report_id', r.id,
    'reason', r.reason,
    'details', r.details,
    'message_snapshot', r.message_snapshot,
    'notified_at', r.notified_at,
    'reporter_handle', reporter.handle,
    'target_handle', target.handle,
    'group_id', r.group_id
  )) INTO v_result
  FROM public.reports r
  JOIN public.users reporter ON reporter.id = r.reporter_id
  JOIN public.users target ON target.id = r.target_user_id
  WHERE r.reporter_id = p_reporter_id AND r.message_id = p_message_id
    AND r.target_user_id = p_target_user_id AND r.target_user_id = v_sender_id
    AND r.group_id = v_group_id AND r.status = 'open';
  IF FOUND THEN
    RETURN v_result;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_blocks b
    WHERE b.blocker_id = p_reporter_id AND b.blocked_id = v_sender_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_not_found';
  END IF;
  IF NOT v_live THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'message_not_found';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_target_user_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  IF p_target_user_id = p_reporter_id OR p_target_user_id <> v_sender_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  SELECT jsonb_build_object(
    'kind', 'live',
    'groupId', m.group_id,
    'clientId', m.client_id,
    'epoch', m.epoch,
    'senderGeneration', m.sender_generation,
    'ctDigest', E'\\x' || encode(extensions.digest(m.ct, 'sha256'), 'hex'),
    'commitment', E'\\x' || encode(m.commitment, 'hex'),
    'authorSignature', E'\\x' || encode(m.signature, 'hex')
  ) INTO v_result
  FROM public.chat_messages m WHERE m.id = p_message_id;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.read_report_chat_binding(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.read_report_chat_binding(uuid, uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.report_content(uuid, uuid, text, uuid, text, text, bytea, bytea)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.report_content(uuid, uuid, text, uuid, text, text, bytea, bytea)
  TO service_role;

REVOKE ALL ON FUNCTION public.read_report_chat_binding(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.read_report_chat_binding(uuid, uuid, uuid) TO service_role;
