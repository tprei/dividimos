-- A room host invites the room's account joiners when it finalizes, so it
-- reads their keys while they hold a live slot in its open or closed room,
-- just as it reads the keys of people it shares a group with.
CREATE OR REPLACE FUNCTION public.get_account_keys(p_user_ids uuid[]) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_user_ids IS NULL OR cardinality(p_user_ids) > 100 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  IF NOT public.increment_rate_limit('account_keys.read', v_actor::text, 120, 60) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'keys_rate_limited';
  END IF;

  RETURN (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'userId', ak.user_id,
          'generation', ak.generation,
          'identityPublicKey', '\x' || encode(ak.identity_public_key, 'hex'),
          'encryptionPublicKey', '\x' || encode(ak.encryption_public_key, 'hex'),
          'endorsement', CASE WHEN ak.endorsement IS NULL THEN NULL
            ELSE '\x' || encode(ak.endorsement, 'hex') END,
          'createdAt', ak.created_at,
          'supersededAt', ak.superseded_at
        )
        ORDER BY ak.user_id, ak.generation
      ),
      '[]'::jsonb
    )
    FROM public.account_keys ak
    JOIN public.users u ON u.id = ak.user_id
    WHERE ak.user_id = ANY(p_user_ids)
      AND (
        ak.user_id = v_actor
        OR (
          u.deleted_at IS NULL
          AND EXISTS (
            SELECT 1
            FROM public.group_members mine
            JOIN public.group_members theirs
              ON theirs.group_id = mine.group_id
             AND theirs.user_id = ak.user_id
             AND theirs.status IN ('invited', 'accepted')
            WHERE mine.user_id = v_actor
              AND mine.status IN ('invited', 'accepted')
          )
        )
        OR (
          u.deleted_at IS NULL
          AND EXISTS (
            SELECT 1
            FROM public.assignment_rooms r
            JOIN public.assignment_room_participants p ON p.room_id = r.id
            WHERE r.host_user_id = v_actor
              AND r.status IN ('open', 'closed')
              AND p.user_id = ak.user_id
              AND p.removed_at IS NULL
          )
        )
        OR EXISTS (
          SELECT 1
          FROM public.group_members mine
          WHERE mine.user_id = v_actor
            AND mine.status IN ('invited', 'accepted')
            AND (
              EXISTS (
                SELECT 1
                FROM public.ledger_expense_versions f
                WHERE f.group_id = mine.group_id
                  AND f.author_id = ak.user_id
              )
              OR EXISTS (
                SELECT 1
                FROM public.ledger_settlements f
                WHERE f.group_id = mine.group_id
                  AND (f.author_id = ak.user_id OR f.void_author_id = ak.user_id)
              )
              OR EXISTS (
                SELECT 1
                FROM public.group_epochs f
                WHERE f.group_id = mine.group_id
                  AND f.created_by = ak.user_id
                  AND f.creator_generation IS NOT NULL
              )
            )
        )
      )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_account_keys(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_account_keys(uuid[]) TO authenticated;
