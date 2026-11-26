-- Committed epoch proofs for the caller's groups, so a client can verify a
-- cached epoch key before use. Epochs without a wrap are included so a proof
-- can be checked before its wrap arrives. Proof-free epochs are omitted.

CREATE FUNCTION public.get_my_keyring_proofs()
RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  RETURN COALESCE(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'groupId', ge.group_id,
          'epoch', ge.epoch,
          'creatorId', ge.created_by,
          'creatorGeneration', ge.creator_generation,
          'commitment', '\x' || encode(ge.commitment, 'hex'),
          'signature', '\x' || encode(ge.signature, 'hex')
        )
        ORDER BY ge.group_id, ge.epoch
      )
      FROM public.group_epochs ge
      JOIN public.group_members gm
        ON gm.group_id = ge.group_id
       AND gm.user_id = v_actor
       AND gm.status IN ('invited', 'accepted')
      WHERE ge.commitment IS NOT NULL
    ),
    '[]'::jsonb
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_keyring_proofs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_keyring_proofs() TO authenticated;

CREATE FUNCTION public.get_group_keyring_proofs(p_group_id uuid)
RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  RETURN COALESCE(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'groupId', ge.group_id,
          'epoch', ge.epoch,
          'creatorId', ge.created_by,
          'creatorGeneration', ge.creator_generation,
          'commitment', '\x' || encode(ge.commitment, 'hex'),
          'signature', '\x' || encode(ge.signature, 'hex')
        )
        ORDER BY ge.epoch
      )
      FROM public.group_epochs ge
      WHERE ge.group_id = p_group_id AND ge.commitment IS NOT NULL
    ),
    '[]'::jsonb
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_group_keyring_proofs(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_group_keyring_proofs(uuid) TO authenticated;
