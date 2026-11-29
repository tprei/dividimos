-- Departures flag the keyring: someone who left holds epoch keys and wraps,
-- so a keyringed group needs a new epoch to lock them out. Leaving, removal,
-- declining an invitation and a block that drops the blocker's invitation
-- all flag it, even when only invitees remain: an invitee who accepts later
-- rotates before writing. Flagged groups get a keyring broadcast on the
-- group topic and on every invitee's user topic. Account deletion already
-- flags every keyringed group the account belonged to.

CREATE FUNCTION public.flag_group_keyring_rotation(p_group_id uuid)
RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  UPDATE public.groups g
  SET rotation_required_at = now()
  WHERE g.id = p_group_id
    AND g.current_epoch IS NOT NULL;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  PERFORM realtime.send(
    jsonb_build_object('group_id', p_group_id),
    'keyring',
    'group:' || p_group_id::text,
    true
  );

  PERFORM public.broadcast_user_event(
    gm.user_id,
    'keyring',
    jsonb_build_object('group_id', p_group_id)
  )
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id AND gm.status = 'invited';
END;
$$;

REVOKE ALL ON FUNCTION public.flag_group_keyring_rotation(uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.leave_group(p_group_id uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_kind public.group_kind;
  v_ledger_version bigint;
  v_event_id bigint;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);
  PERFORM public.assert_member(p_group_id, v_actor);

  SELECT kind, ledger_version INTO v_kind, v_ledger_version FROM public.groups WHERE id = p_group_id;
  IF v_kind = 'dm' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cannot_leave_dm';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.group_balances
    WHERE group_id = p_group_id AND kind = 'user' AND participant_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'outstanding_balance';
  END IF;

  DELETE FROM public.group_members
  WHERE group_id = p_group_id AND user_id = v_actor;

  INSERT INTO public.group_member_departures (group_id, user_id, departed_at)
  VALUES (p_group_id, v_actor, now())
  ON CONFLICT (group_id, user_id)
  DO UPDATE SET departed_at = EXCLUDED.departed_at;

  UPDATE public.group_invite_links
  SET is_active = false
  WHERE group_id = p_group_id AND created_by = v_actor AND is_active;

  DELETE FROM guest_credentials.claim_tokens ct
  USING public.guests g, public.expenses e
  WHERE ct.created_by = v_actor
    AND ct.guest_id = g.id
    AND g.expense_id = e.id
    AND e.group_id = p_group_id;

  PERFORM public.flag_group_keyring_rotation(p_group_id);

  v_event_id := public.emit_event(
    p_group_id,
    'member_left',
    v_actor,
    p_subject_user_id => v_actor,
    p_payload => '{}'::jsonb
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.leave_group(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.leave_group(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.remove_member(p_group_id uuid, p_user_id uuid) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_creator_id uuid;
  v_kind public.group_kind;
  v_ledger_version bigint;
  v_event_id bigint;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);

  SELECT creator_id, kind, ledger_version INTO v_creator_id, v_kind, v_ledger_version FROM public.groups WHERE id = p_group_id;
  IF v_creator_id <> v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_creator';
  END IF;

  PERFORM public.assert_member(p_group_id, v_actor);

  IF p_user_id = v_creator_id THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.group_members WHERE group_id = p_group_id AND user_id = p_user_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_a_member';
  END IF;

  IF v_kind = 'dm' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cannot_leave_dm';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.group_balances
    WHERE group_id = p_group_id AND kind = 'user' AND participant_id = p_user_id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'outstanding_balance';
  END IF;

  DELETE FROM public.group_members
  WHERE group_id = p_group_id AND user_id = p_user_id;

  INSERT INTO public.group_member_exclusions (group_id, user_id, excluded_by, excluded_at)
  VALUES (p_group_id, p_user_id, v_actor, now())
  ON CONFLICT (group_id, user_id)
  DO UPDATE SET excluded_by = EXCLUDED.excluded_by,
                excluded_at = EXCLUDED.excluded_at;

  INSERT INTO public.group_member_departures (group_id, user_id, departed_at)
  VALUES (p_group_id, p_user_id, now())
  ON CONFLICT (group_id, user_id)
  DO UPDATE SET departed_at = EXCLUDED.departed_at;

  UPDATE public.group_invite_links
  SET is_active = false
  WHERE group_id = p_group_id AND created_by = p_user_id AND is_active;

  DELETE FROM guest_credentials.claim_tokens ct
  USING public.guests g, public.expenses e
  WHERE ct.created_by = p_user_id
    AND ct.guest_id = g.id
    AND g.expense_id = e.id
    AND e.group_id = p_group_id;

  PERFORM public.flag_group_keyring_rotation(p_group_id);

  v_event_id := public.emit_event(
    p_group_id,
    'member_removed',
    v_actor,
    p_subject_user_id => p_user_id,
    p_payload => '{}'::jsonb
  );

  PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.remove_member(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_member(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.decline_invitation(p_group_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
  v_status public.member_status;
  v_ledger_version bigint;
  v_invited_by uuid;
  v_kind public.group_kind;
  v_event_id bigint;
  v_invalidated boolean := false;
  v_new_payload jsonb;
  v_new_version_no integer;
  v_change_summary jsonb;
  v_display_name text;
  v_is_payer boolean;
  v_rec record;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.lock_group(p_group_id);

  IF EXISTS (
    SELECT 1 FROM public.group_member_exclusions
    WHERE group_id = p_group_id AND user_id = v_actor
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'member_excluded';
  END IF;

  SELECT status, invited_by INTO v_status, v_invited_by FROM public.group_members
  WHERE group_id = p_group_id AND user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND OR v_status <> 'invited' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'not_invited';
  END IF;

  SELECT kind, ledger_version INTO v_kind, v_ledger_version FROM public.groups WHERE id = p_group_id;

  IF v_kind = 'dm' THEN
    IF v_invited_by IS NOT NULL THEN
      PERFORM public.broadcast_user(v_invited_by, p_group_id);
    END IF;
    INSERT INTO public.dm_opt_outs (user_id, other_user_id)
    VALUES (
      v_actor,
      (
        SELECT CASE WHEN g.dm_user_a = v_actor THEN g.dm_user_b ELSE g.dm_user_a END
        FROM public.groups AS g
        WHERE g.id = p_group_id
      )
    )
    ON CONFLICT DO NOTHING;
    DELETE FROM public.groups WHERE id = p_group_id;
  ELSE
    BEGIN
      FOR v_rec IN
        SELECT
          e.id AS expense_id,
          e.status AS expense_status,
          e.current_version_no,
          ev.occurred_on,
          ev.title,
          ev.merchant_name,
          ev.expense_type,
          ev.total_cents,
          ev.service_fee_bps,
          ev.fixed_fee_cents,
          ep.payload,
          pi.participant_index
        FROM public.expenses e
        JOIN public.expense_versions ev
          ON ev.expense_id = e.id AND ev.version_no = e.current_version_no
        CROSS JOIN LATERAL public.effective_expense_payload(e.id, e.current_version_no) AS ep(payload)
        CROSS JOIN LATERAL (
          SELECT (ord.idx - 1)::integer AS participant_index
          FROM jsonb_array_elements(COALESCE(ep.payload->'participants', '[]'::jsonb))
            WITH ORDINALITY AS ord(p, idx)
          WHERE ord.p->>'kind' = 'user'
            AND ord.p ? 'userId'
            AND ord.p->>'userId' = v_actor::text
          LIMIT 1
        ) pi
        WHERE e.group_id = p_group_id
        FOR UPDATE OF e
      LOOP
        v_is_payer := EXISTS (
          SELECT 1
          FROM jsonb_array_elements(COALESCE(v_rec.payload->'payers', '[]'::jsonb)) AS py(p)
          WHERE (py.p->>'participantIndex')::integer = v_rec.participant_index
        );

        IF v_is_payer AND EXISTS (
          SELECT 1
          FROM jsonb_array_elements(COALESCE(v_rec.payload->'participants', '[]'::jsonb)) AS pp(p)
          WHERE pp.p->>'kind' = 'user'
            AND pp.p ? 'userId'
            AND (pp.p->>'userId')::uuid <> v_actor
            AND public.is_former_member(p_group_id, (pp.p->>'userId')::uuid)
        ) THEN
          v_is_payer := false;
        END IF;

        IF v_is_payer THEN
          IF v_rec.expense_status = 'active' THEN
            UPDATE public.expenses
            SET status = 'deleted',
                deleted_at = now(),
                deleted_by = v_actor,
                declined_user_ids = CASE
                  WHEN v_actor = ANY(declined_user_ids) THEN declined_user_ids
                  ELSE array_append(declined_user_ids, v_actor)
                END
            WHERE id = v_rec.expense_id;

            v_event_id := public.emit_event(
              p_group_id, 'expense_deleted', v_actor, v_rec.expense_id,
              NULL, NULL, jsonb_build_object('title', v_rec.title, 'totalCents', v_rec.total_cents)
            );
            v_invalidated := true;
          ELSE
            UPDATE public.expenses
            SET declined_user_ids = CASE
                  WHEN v_actor = ANY(declined_user_ids) THEN declined_user_ids
                  ELSE array_append(declined_user_ids, v_actor)
                END
            WHERE id = v_rec.expense_id;
          END IF;
        ELSE
          v_display_name := (
            SELECT name FROM public.users WHERE id = v_actor
          );
          v_new_payload := jsonb_set(
            v_rec.payload,
            ARRAY['participants', v_rec.participant_index::text],
            jsonb_build_object('kind', 'guest', 'displayName', v_display_name)
          );
          v_new_payload := public.resolve_expense_participants(v_rec.expense_id, v_new_payload);
          v_new_version_no := v_rec.current_version_no + 1;
          INSERT INTO public.expense_versions (
            expense_id, version_no, author_id, occurred_on, title, merchant_name, expense_type,
            total_cents, service_fee_bps, fixed_fee_cents, payload, change_summary
          ) VALUES (
            v_rec.expense_id, v_new_version_no, v_actor, v_rec.occurred_on, v_rec.title, v_rec.merchant_name,
            v_rec.expense_type, v_rec.total_cents, v_rec.service_fee_bps, v_rec.fixed_fee_cents,
            v_new_payload, NULL
          );
          v_change_summary := public.expense_change_summary(v_rec.expense_id, v_rec.current_version_no, v_new_version_no);
          UPDATE public.expense_versions SET change_summary = v_change_summary
          WHERE expense_id = v_rec.expense_id AND version_no = v_new_version_no;

          UPDATE public.expenses
          SET current_version_no = v_new_version_no,
              declined_user_ids = array_remove(declined_user_ids, v_actor)
          WHERE id = v_rec.expense_id;

          IF v_rec.expense_status = 'active' THEN
            v_event_id := public.emit_event(
              p_group_id, 'expense_edited', v_actor, v_rec.expense_id,
              NULL, NULL, v_change_summary
            );
          END IF;
          v_invalidated := true;
        END IF;
      END LOOP;

      IF v_invalidated THEN
        v_ledger_version := public.recompute_group_balances(p_group_id);
        PERFORM public.broadcast_group(p_group_id, v_ledger_version, v_event_id);
      END IF;
    EXCEPTION
      WHEN others THEN
        IF SQLERRM = 'former_member_balance'
           AND public.is_former_member(p_group_id, v_actor) THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'outstanding_balance';
        END IF;
        RAISE;
    END;

    IF EXISTS (
      SELECT 1 FROM public.group_balances
      WHERE group_id = p_group_id AND kind = 'user' AND participant_id = v_actor
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'outstanding_balance';
    END IF;

    DELETE FROM public.group_members
    WHERE group_id = p_group_id AND user_id = v_actor;

    PERFORM public.flag_group_keyring_rotation(p_group_id);

    IF v_invited_by IS NOT NULL THEN
      PERFORM public.broadcast_user(v_invited_by, p_group_id);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'groupId', p_group_id,
    'ledgerVersion', v_ledger_version,
    'eventId', v_event_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.decline_invitation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decline_invitation(uuid) TO service_role, authenticated;

CREATE OR REPLACE FUNCTION public.block_user(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_actor uuid;
  v_dropped_groups uuid[];
  v_candidate_groups uuid[];
  v_candidate_group uuid;
BEGIN
  v_actor := public.current_user_id();
  IF p_user_id IS NULL OR p_user_id = v_actor THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;
  IF NOT public.increment_rate_limit('user_blocks', v_actor::text, 30, 3600) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'block_rate_limited';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id AND onboarded) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'user_not_found';
  END IF;
  PERFORM 1 FROM public.users WHERE id = v_actor FOR NO KEY UPDATE;
  INSERT INTO public.user_blocks(blocker_id, blocked_id) VALUES (v_actor, p_user_id)
  ON CONFLICT (blocker_id, blocked_id) DO NOTHING;

  SELECT COALESCE(array_agg(DISTINCT gm.group_id ORDER BY gm.group_id), ARRAY[]::uuid[]) INTO v_candidate_groups
  FROM public.group_members gm
  WHERE gm.user_id = v_actor AND gm.invited_by = p_user_id AND gm.status = 'invited';
  FOREACH v_candidate_group IN ARRAY v_candidate_groups LOOP
    PERFORM public.lock_group(v_candidate_group);
  END LOOP;

  WITH dropped AS (
    DELETE FROM public.group_members gm
    WHERE gm.user_id = v_actor
      AND gm.invited_by = p_user_id
      AND gm.status = 'invited'
      AND EXISTS (
        SELECT 1 FROM public.groups g
        WHERE g.id = gm.group_id AND g.kind = 'group'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.group_balances gb
        WHERE gb.group_id = gm.group_id AND gb.kind = 'user' AND gb.participant_id = v_actor
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.current_expense_participants cep
        JOIN public.expenses e ON e.id = cep.expense_id
        WHERE e.group_id = gm.group_id AND cep.user_id = v_actor
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.ledger_expense_versions lev
        WHERE lev.group_id = gm.group_id AND v_actor = ANY (lev.participant_user_ids)
      )
    RETURNING gm.group_id
  )
  SELECT COALESCE(array_agg(DISTINCT dropped.group_id), ARRAY[]::uuid[]) INTO v_dropped_groups
  FROM dropped;

  PERFORM public.flag_group_keyring_rotation(dropped_group_id)
  FROM unnest(v_dropped_groups) AS dropped_group_id;

  PERFORM realtime.send('{}'::jsonb, 'blocks_changed', 'user:' || v_actor::text, true);
  RETURN public.get_user_blocks();
END;
$function$;

REVOKE ALL ON FUNCTION public.block_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.block_user(uuid) TO authenticated, service_role;
