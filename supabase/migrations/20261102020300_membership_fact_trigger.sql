-- Membership changes mirror into the ordered fact log. The trigger is
-- purely mechanical: it records what happened to group_members (insert →
-- that row's status, any status flip → accepted, delete → departed) and
-- every rule about who may join or leave stays in the membership RPCs. It
-- must not filter or interpret, because clients fold these facts to rebuild
-- former-member freezes and claim merging. The NULL-seq guard keeps the
-- trigger silent while a group delete cascade is already removing the
-- group row: its fact log dies with it, so there is nothing left to order.

SET lock_timeout = '5s';

CREATE FUNCTION public.append_group_membership_fact() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_seq bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_seq := public.next_ledger_seq(NEW.group_id);
    IF v_seq IS NULL THEN RETURN NULL; END IF;
    INSERT INTO public.ledger_membership_facts (group_id, seq, user_id, change)
    VALUES (NEW.group_id, v_seq, NEW.user_id, NEW.status::text);
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.status <> OLD.status THEN
      v_seq := public.next_ledger_seq(NEW.group_id);
      IF v_seq IS NULL THEN RETURN NULL; END IF;
      INSERT INTO public.ledger_membership_facts (group_id, seq, user_id, change)
      VALUES (NEW.group_id, v_seq, NEW.user_id, NEW.status::text);
    END IF;
  ELSE
    v_seq := public.next_ledger_seq(OLD.group_id);
    IF v_seq IS NULL THEN RETURN NULL; END IF;
    INSERT INTO public.ledger_membership_facts (group_id, seq, user_id, change)
    VALUES (OLD.group_id, v_seq, OLD.user_id, 'departed');
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.append_group_membership_fact()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_group_membership_fact() TO service_role;

CREATE TRIGGER group_members_append_ledger_fact
  AFTER INSERT OR UPDATE OF status OR DELETE ON public.group_members
  FOR EACH ROW EXECUTE FUNCTION public.append_group_membership_fact();
