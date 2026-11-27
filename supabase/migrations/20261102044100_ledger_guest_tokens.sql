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
REVOKE ALL ON TABLE guest_credentials.ledger_claim_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE guest_credentials.ledger_claim_tokens TO service_role;

ALTER TABLE public.ledger_guests
  ADD CONSTRAINT ledger_guests_claim_seq_state
    CHECK ((claimed_by IS NULL) = (claimed_seq IS NULL)) NOT VALID;
