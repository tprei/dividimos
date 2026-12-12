SET lock_timeout = '5s';

CREATE FUNCTION public.emit_ledger_event(
  p_group_id uuid,
  p_kind public.event_kind,
  p_actor uuid,
  p_subject_user_id uuid DEFAULT NULL,
  p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS bigint
  LANGUAGE sql
  VOLATILE
  SECURITY INVOKER
  SET search_path = public, pg_temp
AS $function$
  INSERT INTO public.group_events (group_id, kind, actor_id, subject_user_id, payload)
  VALUES (p_group_id, p_kind, p_actor, p_subject_user_id, p_payload)
  RETURNING id;
$function$;

REVOKE ALL ON FUNCTION public.emit_ledger_event(uuid, public.event_kind, uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
