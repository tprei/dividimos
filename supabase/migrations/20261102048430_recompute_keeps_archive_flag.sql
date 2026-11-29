-- supersedes: public.recompute_group_balances(p_group_id uuid) introduced 20261001100100
-- Recompute rewrites only the balance projection and bumps the ledger version.
-- Archive is a per-view flag: recompute never auto-unarchives; only unarchive_group clears it.
CREATE OR REPLACE FUNCTION public.recompute_group_balances(p_group_id uuid) RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_version bigint;
  v_former_balances jsonb;
BEGIN
  SELECT COALESCE(jsonb_object_agg(gb.participant_id, gb.net_cents), '{}'::jsonb)
    INTO v_former_balances
    FROM public.group_balances gb
   WHERE gb.group_id = p_group_id
     AND gb.kind = 'user'
     AND public.is_former_member(p_group_id, gb.participant_id);

  DELETE FROM public.group_balances WHERE group_id = p_group_id;
  INSERT INTO public.group_balances (group_id, kind, participant_id, net_cents)
  SELECT p_group_id, kind, participant_id, SUM(delta)
  FROM (
    SELECT cep.kind, COALESCE(cep.user_id, cep.guest_id) AS participant_id,
           (cep.paid_cents - cep.share_cents)::bigint AS delta
    FROM public.current_expense_participants cep
    JOIN public.expenses e ON e.id = cep.expense_id
    WHERE e.group_id = p_group_id
    UNION ALL
    SELECT 'user'::public.participant_kind, s.from_user_id, s.amount_cents::bigint FROM public.settlements s
     WHERE s.group_id = p_group_id AND s.status = 'confirmed'
    UNION ALL
    SELECT 'user'::public.participant_kind, s.to_user_id, -s.amount_cents::bigint FROM public.settlements s
     WHERE s.group_id = p_group_id AND s.status = 'confirmed'
  ) t
  GROUP BY kind, participant_id
  HAVING SUM(delta) <> 0;
  IF EXISTS (
    SELECT 1
    FROM public.group_balances gb
   WHERE gb.group_id = p_group_id
     AND gb.kind = 'user'
     AND public.is_former_member(p_group_id, gb.participant_id)
     AND COALESCE(v_former_balances ->> (gb.participant_id::text), '0')::bigint <> gb.net_cents
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'former_member_balance';
  END IF;
  UPDATE public.groups SET ledger_version = ledger_version + 1 WHERE id = p_group_id
    RETURNING ledger_version INTO v_version;
  RETURN v_version;
END;
$$;

REVOKE ALL ON FUNCTION public.recompute_group_balances(uuid) FROM PUBLIC, anon, authenticated;
