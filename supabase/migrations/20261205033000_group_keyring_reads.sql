SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.get_group_keyring_state(p_group_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_state record;
  v_members jsonb;
  v_pending jsonb;
  v_my_generation integer;
  v_my_wraps jsonb;
  v_epochs jsonb;
BEGIN
  v_actor := public.current_user_id();

  IF p_group_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'invalid_argument';
  END IF;

  PERFORM public.assert_member_or_invited(p_group_id, v_actor);

  SELECT current_epoch, rotation_required_at INTO v_state
  FROM public.groups WHERE id = p_group_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'userId', gm.user_id,
        'status', gm.status,
        'generation', ak.generation
      ) ORDER BY gm.user_id
    ),
    '[]'::jsonb
  )
  INTO v_members
  FROM public.group_members gm
  LEFT JOIN public.account_keys ak
    ON ak.user_id = gm.user_id AND ak.superseded_at IS NULL
  WHERE gm.group_id = p_group_id AND gm.status IN ('invited', 'accepted');

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', gm.group_id,
        'userId', gm.user_id,
        'generation', ak.generation
      ) ORDER BY gm.user_id
    ),
    '[]'::jsonb
  )
  INTO v_pending
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id
  JOIN public.account_keys ak
    ON ak.user_id = gm.user_id
   AND ak.superseded_at IS NULL
  WHERE gm.group_id = p_group_id
    AND gm.status IN ('invited', 'accepted')
    AND gm.user_id <> v_actor
    AND g.current_epoch IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.group_members mine
      WHERE mine.group_id = gm.group_id
        AND mine.user_id = v_actor
        AND mine.status = 'accepted'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.keyring_wraps kw
      WHERE kw.group_id = gm.group_id
        AND kw.epoch = g.current_epoch
        AND kw.recipient_id = gm.user_id
        AND kw.recipient_generation = ak.generation
    );

  SELECT ak.generation INTO v_my_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF v_my_generation IS NULL THEN
    v_my_wraps := '[]'::jsonb;
  ELSE
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'epoch', kw.epoch,
          'sealed', '\x' || encode(kw.sealed, 'hex')
        ) ORDER BY kw.epoch
      ),
      '[]'::jsonb
    )
    INTO v_my_wraps
    FROM public.keyring_wraps kw
    WHERE kw.group_id = p_group_id
      AND kw.recipient_id = v_actor
      AND kw.recipient_generation = v_my_generation;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', ge.group_id,
        'epoch', ge.epoch,
        'creatorId', ge.created_by,
        'creatorGeneration', ge.creator_generation,
        'commitment', '\x' || encode(ge.commitment, 'hex'),
        'signature', '\x' || encode(ge.signature, 'hex')
      ) ORDER BY ge.epoch
    ),
    '[]'::jsonb
  )
  INTO v_epochs
  FROM public.group_epochs ge
  WHERE ge.group_id = p_group_id AND ge.commitment IS NOT NULL;

  RETURN jsonb_build_object(
    'currentEpoch', v_state.current_epoch,
    'rotationRequiredAt', v_state.rotation_required_at,
    'members', v_members,
    'pending', v_pending,
    'myWraps', v_my_wraps,
    'epochs', v_epochs
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_keyring_state() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_generation integer;
  v_groups jsonb;
  v_wraps jsonb;
  v_pending jsonb;
  v_epochs jsonb;
BEGIN
  v_actor := public.current_user_id();

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', g.id,
        'currentEpoch', g.current_epoch,
        'rotationRequiredAt', g.rotation_required_at
      ) ORDER BY g.id
    ),
    '[]'::jsonb
  )
  INTO v_groups
  FROM public.groups g
  JOIN public.group_members gm
    ON gm.group_id = g.id AND gm.user_id = v_actor AND gm.status IN ('invited', 'accepted')
  WHERE g.current_epoch IS NOT NULL;

  SELECT ak.generation INTO v_generation
  FROM public.account_keys ak
  WHERE ak.user_id = v_actor AND ak.superseded_at IS NULL;

  IF v_generation IS NULL THEN
    v_wraps := '[]'::jsonb;
  ELSE
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'groupId', kw.group_id,
          'epoch', kw.epoch,
          'sealed', '\x' || encode(kw.sealed, 'hex')
        ) ORDER BY kw.group_id, kw.epoch
      ),
      '[]'::jsonb
    )
    INTO v_wraps
    FROM public.keyring_wraps kw
    JOIN public.groups g ON g.id = kw.group_id
    JOIN public.group_members gm
      ON gm.group_id = kw.group_id AND gm.user_id = v_actor AND gm.status IN ('invited', 'accepted')
    WHERE kw.recipient_id = v_actor AND kw.recipient_generation = v_generation;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', gm.group_id,
        'userId', gm.user_id,
        'generation', ak.generation
      ) ORDER BY gm.group_id, gm.user_id
    ),
    '[]'::jsonb
  )
  INTO v_pending
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id
  JOIN public.account_keys ak
    ON ak.user_id = gm.user_id
   AND ak.superseded_at IS NULL
  WHERE g.current_epoch IS NOT NULL
    AND gm.status IN ('invited', 'accepted')
    AND gm.user_id <> v_actor
    AND EXISTS (
      SELECT 1 FROM public.group_members mine
      WHERE mine.group_id = gm.group_id
        AND mine.user_id = v_actor
        AND mine.status = 'accepted'
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.keyring_wraps kw
      WHERE kw.group_id = gm.group_id
        AND kw.epoch = g.current_epoch
        AND kw.recipient_id = gm.user_id
        AND kw.recipient_generation = ak.generation
    );

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'groupId', ge.group_id,
        'epoch', ge.epoch,
        'creatorId', ge.created_by,
        'creatorGeneration', ge.creator_generation,
        'commitment', '\x' || encode(ge.commitment, 'hex'),
        'signature', '\x' || encode(ge.signature, 'hex')
      ) ORDER BY ge.group_id, ge.epoch
    ),
    '[]'::jsonb
  )
  INTO v_epochs
  FROM public.group_epochs ge
  JOIN public.group_members gm
    ON gm.group_id = ge.group_id
   AND gm.user_id = v_actor
   AND gm.status IN ('invited', 'accepted')
  WHERE ge.commitment IS NOT NULL;

  RETURN jsonb_build_object(
    'groups', v_groups,
    'wraps', v_wraps,
    'pending', v_pending,
    'epochs', v_epochs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_group_keyring_state(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_group_keyring_state(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.get_my_keyring_state() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_my_keyring_state() TO authenticated;

REVOKE ALL ON FUNCTION public.get_group_keyring_state(uuid)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_group_keyring_state(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.get_my_keyring_state() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_my_keyring_state() TO authenticated;
