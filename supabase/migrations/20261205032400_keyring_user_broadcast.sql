SET lock_timeout = '5s';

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
