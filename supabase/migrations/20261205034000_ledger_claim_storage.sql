SET lock_timeout = '5s';

CREATE TABLE guest_credentials.ledger_claim_tokens (
  guest_id uuid PRIMARY KEY,
  token_digest bytea UNIQUE NOT NULL,
  generation integer NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  created_by uuid NOT NULL,
  expense_version_no integer NOT NULL,
  keyring_epoch integer NOT NULL,
  sealed_keyring bytea,
  sealed_preview bytea,
  revoked_at timestamptz
);

ALTER TABLE guest_credentials.ledger_claim_tokens
  ADD CONSTRAINT ledger_claim_tokens_guest_fk FOREIGN KEY (guest_id)
    REFERENCES public.ledger_guests(id) ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT ledger_claim_tokens_creator_fk FOREIGN KEY (created_by)
    REFERENCES public.users(id) NOT VALID,
  ADD CONSTRAINT ledger_claim_tokens_shape CHECK (
    octet_length(token_digest) = 32 AND generation > 0 AND expense_version_no > 0 AND keyring_epoch > 0
    AND (sealed_keyring IS NULL) = (sealed_preview IS NULL)
    AND (sealed_keyring IS NULL OR octet_length(sealed_keyring) BETWEEN 1 AND 65536)
    AND (sealed_preview IS NULL OR octet_length(sealed_preview) BETWEEN 1 AND 4096)
    AND (revoked_at IS NULL OR sealed_keyring IS NULL)
  ) NOT VALID;

ALTER TABLE guest_credentials.ledger_claim_tokens ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ledger_guests
  ADD CONSTRAINT ledger_guests_claim_seq_state
    CHECK ((claimed_by IS NULL) = (claimed_seq IS NULL)) NOT VALID;

ALTER TABLE guest_credentials.ledger_claim_tokens
  ADD COLUMN preview_schema smallint,
  ADD CONSTRAINT ledger_claim_tokens_preview_schema_check
    CHECK (preview_schema IS NULL OR preview_schema = 2)
    NOT VALID;

CREATE FUNCTION guest_credentials.ledger_guest_routing(p_guest_id uuid)
RETURNS TABLE (
  group_id uuid, group_creator_id uuid, expense_id uuid, expense_creator_id uuid,
  expense_version_no integer, claimed_by uuid, keyring_epoch integer, participant_user_ids uuid[]
)
  LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT grp.id, grp.creator_id, e.id, e.creator_id, v.version_no,
    g.claimed_by, grp.current_epoch, v.participant_user_ids
  FROM public.ledger_guests g
  JOIN public.groups grp ON grp.id = g.group_id
  JOIN public.ledger_expenses e ON e.id = g.created_in_expense_id AND e.group_id = grp.id
  JOIN public.ledger_expense_versions v ON v.expense_id = e.id AND v.version_no = e.current_version_no
    AND v.group_id = grp.id AND v.lifecycle = 'active'
  WHERE g.id = p_guest_id AND e.status = 'active' AND g.id = ANY (v.guest_ids)
$$;

CREATE OR REPLACE FUNCTION guest_credentials.lock_ledger_claim_token(p_token text)
RETURNS guest_credentials.ledger_claim_tokens
 LANGUAGE plpgsql VOLATILE SET search_path = ''
AS $$
DECLARE
 v_digest bytea;
 v_guest_id uuid;
 v_group_id uuid;
 v_claimed_by uuid;
 v_token guest_credentials.ledger_claim_tokens%ROWTYPE;
BEGIN
 -- Writes nothing: a stale token is refused without taking the group lock.
 IF p_token IS NULL OR length(p_token) <> 48 OR p_token !~ '^gst1_[A-Za-z0-9_-]{43}$' THEN
 RETURN NULL;
 END IF;
 v_digest := extensions.digest(convert_to(p_token, 'utf8'), 'sha256');
 SELECT t.* INTO v_token FROM guest_credentials.ledger_claim_tokens t WHERE t.token_digest = v_digest;
 IF NOT FOUND THEN RETURN NULL; END IF;
 v_guest_id := v_token.guest_id;
 SELECT g.group_id, g.claimed_by INTO v_group_id, v_claimed_by
 FROM public.ledger_guests g WHERE g.id = v_guest_id;

 IF v_claimed_by IS NULL AND NOT (
 v_token.revoked_at IS NULL AND v_token.expires_at > clock_timestamp() AND EXISTS (
 SELECT 1 FROM guest_credentials.ledger_guest_routing(v_guest_id) r
 JOIN public.groups grp ON grp.id = r.group_id AND grp.rotation_required_at IS NULL
 JOIN public.group_members gm ON gm.group_id = grp.id AND gm.user_id = v_token.created_by AND gm.status = 'accepted'
 WHERE r.expense_version_no = v_token.expense_version_no AND r.keyring_epoch = v_token.keyring_epoch
 )
 ) THEN
 RETURN NULL;
 END IF;
 IF v_claimed_by IS NOT NULL THEN RETURN v_token; END IF;

 PERFORM 1 FROM public.groups WHERE id = v_group_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT g.claimed_by INTO v_claimed_by FROM public.ledger_guests g
 WHERE g.id = v_guest_id AND g.group_id = v_group_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT t.* INTO v_token FROM guest_credentials.ledger_claim_tokens t
 WHERE t.guest_id = v_guest_id AND t.token_digest = v_digest FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF v_claimed_by IS NULL AND NOT (
 v_token.revoked_at IS NULL AND v_token.expires_at > clock_timestamp() AND EXISTS (
 SELECT 1 FROM guest_credentials.ledger_guest_routing(v_guest_id) r
 JOIN public.groups grp ON grp.id = r.group_id AND grp.rotation_required_at IS NULL
 JOIN public.group_members gm ON gm.group_id = grp.id AND gm.user_id = v_token.created_by AND gm.status = 'accepted'
 WHERE r.expense_version_no = v_token.expense_version_no AND r.keyring_epoch = v_token.keyring_epoch
 )
 ) THEN
 RETURN NULL;
 END IF;
 RETURN v_token;
END;
$$;

ALTER TABLE guest_credentials.ledger_claim_tokens
  ADD CONSTRAINT ledger_claim_tokens_preview_schema_v2_check CHECK (
    preview_schema = 2 OR (sealed_keyring IS NULL AND sealed_preview IS NULL)
  ) NOT VALID;

REVOKE ALL ON TABLE guest_credentials.ledger_claim_tokens FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE guest_credentials.ledger_claim_tokens TO service_role;

REVOKE ALL ON FUNCTION guest_credentials.lock_ledger_claim_token(text) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION guest_credentials.lock_ledger_claim_token(text) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION guest_credentials.ledger_guest_routing(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION guest_credentials.lock_ledger_claim_token(text) FROM PUBLIC, anon, authenticated;
