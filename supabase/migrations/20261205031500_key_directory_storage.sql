SET lock_timeout = '5s';

CREATE TABLE public.account_keys (
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  generation integer NOT NULL CHECK (generation >= 1),
  identity_public_key bytea NOT NULL CHECK (octet_length(identity_public_key) = 32),
  encryption_public_key bytea NOT NULL CHECK (octet_length(encryption_public_key) = 32),
  endorsement bytea CHECK (endorsement IS NULL OR octet_length(endorsement) = 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  superseded_at timestamptz,
  PRIMARY KEY (user_id, generation)
);

CREATE UNIQUE INDEX account_keys_one_active
  ON public.account_keys (user_id) WHERE superseded_at IS NULL;

CREATE TABLE public.account_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 60),
  session_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);

CREATE UNIQUE INDEX account_devices_one_per_session
  ON public.account_devices (user_id, session_id) WHERE session_id IS NOT NULL;

CREATE TABLE public.group_epochs (
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  epoch integer NOT NULL CHECK (epoch >= 1),
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, epoch)
);

CREATE TABLE public.keyring_wraps (
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  epoch integer NOT NULL,
  recipient_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  recipient_generation integer NOT NULL,
  sealed bytea NOT NULL CHECK (octet_length(sealed) BETWEEN 1 AND 256),
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, epoch, recipient_id, recipient_generation),
  FOREIGN KEY (group_id, epoch) REFERENCES public.group_epochs(group_id, epoch) ON DELETE CASCADE,
  FOREIGN KEY (recipient_id, recipient_generation)
    REFERENCES public.account_keys(user_id, generation) ON DELETE CASCADE
);

CREATE TABLE public.keyring_discards (
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  generation integer NOT NULL,
  fulfilled_by uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id, generation, fulfilled_by)
);

CREATE TABLE public.device_approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  device_label text NOT NULL CHECK (length(btrim(device_label)) BETWEEN 1 AND 60),
  commitment bytea NOT NULL CHECK (octet_length(commitment) = 32),
  approver_nonce bytea CHECK (approver_nonce IS NULL OR octet_length(approver_nonce) = 32),
  ephemeral_public_key bytea CHECK (ephemeral_public_key IS NULL OR octet_length(ephemeral_public_key) = 32),
  requester_nonce bytea CHECK (requester_nonce IS NULL OR octet_length(requester_nonce) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  sealed_bundle bytea CHECK (sealed_bundle IS NULL OR octet_length(sealed_bundle) BETWEEN 1 AND 1024),
  approved_at timestamptz,
  consumed_at timestamptz
);

CREATE TABLE public.account_key_backups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  generation integer NOT NULL,
  credential_id_digest bytea NOT NULL CHECK (octet_length(credential_id_digest) = 32),
  sealed_bundle bytea NOT NULL CHECK (octet_length(sealed_bundle) BETWEEN 1 AND 1024),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, credential_id_digest),
  FOREIGN KEY (user_id, generation)
    REFERENCES public.account_keys(user_id, generation) ON DELETE CASCADE
);

ALTER TABLE public.groups ADD COLUMN current_epoch integer;

ALTER TABLE public.groups ADD COLUMN rotation_required_at timestamptz;

ALTER TABLE public.account_keys ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.account_devices ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.group_epochs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.keyring_wraps ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.device_approval_requests ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.account_key_backups ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.keyring_discards ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.group_epochs
  ADD COLUMN commitment bytea,
  ADD COLUMN signature bytea,
  ADD COLUMN creator_generation integer;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_commitment_size
    CHECK (commitment IS NULL OR octet_length(commitment) = 32) NOT VALID;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_signature_size
    CHECK (signature IS NULL OR octet_length(signature) = 64) NOT VALID;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_creator_generation_positive
    CHECK (creator_generation IS NULL OR creator_generation >= 1) NOT VALID;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_proof_presence
    CHECK (
      (commitment IS NULL AND signature IS NULL AND creator_generation IS NULL)
      OR (commitment IS NOT NULL AND signature IS NOT NULL AND creator_generation IS NOT NULL)
    ) NOT VALID;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_creator_key_fk
    FOREIGN KEY (created_by, creator_generation)
    REFERENCES public.account_keys (user_id, generation) NOT VALID;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_commitment_present CHECK (commitment IS NOT NULL) NOT VALID;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_signature_present CHECK (signature IS NOT NULL) NOT VALID;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_creator_generation_present CHECK (creator_generation IS NOT NULL) NOT VALID;

ALTER TABLE public.group_epochs
  VALIDATE CONSTRAINT group_epochs_commitment_present;

ALTER TABLE public.group_epochs
  VALIDATE CONSTRAINT group_epochs_signature_present;

ALTER TABLE public.group_epochs
  VALIDATE CONSTRAINT group_epochs_creator_generation_present;

ALTER TABLE public.group_epochs ALTER COLUMN commitment SET NOT NULL;

ALTER TABLE public.group_epochs ALTER COLUMN signature SET NOT NULL;

ALTER TABLE public.group_epochs ALTER COLUMN creator_generation SET NOT NULL;

REVOKE ALL ON public.account_keys FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.account_devices FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.group_epochs FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.keyring_wraps FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.device_approval_requests FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.account_key_backups FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.keyring_discards FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_keys TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_devices TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.group_epochs TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.keyring_wraps TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.device_approval_requests TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_key_backups TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.keyring_discards TO service_role;
