SET lock_timeout = '5s';

CREATE FUNCTION public.next_ledger_seq(p_group_id uuid) RETURNS bigint
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public
AS $$
  UPDATE public.groups SET ledger_version = ledger_version + 1
  WHERE id = p_group_id
  RETURNING ledger_version;
$$;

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

CREATE TRIGGER group_members_append_ledger_fact
  AFTER INSERT OR UPDATE OF status OR DELETE ON public.group_members
  FOR EACH ROW EXECUTE FUNCTION public.append_group_membership_fact();

REVOKE ALL ON FUNCTION public.next_ledger_seq(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.next_ledger_seq(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.append_group_membership_fact()
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.append_group_membership_fact() TO service_role;
