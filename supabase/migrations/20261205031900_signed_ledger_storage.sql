SET lock_timeout = '5s';

CREATE TABLE public.ledger_expenses (
  id uuid PRIMARY KEY,
  client_id uuid NOT NULL UNIQUE,
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  creator_id uuid NOT NULL REFERENCES public.users(id),
  status public.expense_status NOT NULL,
  current_version_no integer NOT NULL CHECK (current_version_no >= 1),
  receipt_digest bytea CHECK (receipt_digest IS NULL OR octet_length(receipt_digest) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT ledger_expenses_deleted_matches_status CHECK (
    (status = 'deleted') = (deleted_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX ledger_expenses_creator_receipt_active_idx
  ON public.ledger_expenses (creator_id, receipt_digest)
  WHERE status = 'active' AND receipt_digest IS NOT NULL;

CREATE INDEX ledger_expenses_group_contents_idx
  ON public.ledger_expenses (group_id, created_at DESC, id DESC);

CREATE INDEX ledger_expenses_creator_contents_idx
  ON public.ledger_expenses (creator_id, created_at DESC, id DESC);

CREATE TABLE public.ledger_expense_versions (
  expense_id uuid NOT NULL REFERENCES public.ledger_expenses(id) ON DELETE CASCADE,
  version_no integer NOT NULL CHECK (version_no >= 1),
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  seq bigint NOT NULL CHECK (seq >= 1),
  author_id uuid NOT NULL REFERENCES public.users(id),
  author_generation integer NOT NULL CHECK (author_generation >= 1),
  epoch integer NOT NULL CHECK (epoch >= 1),
  schema_version smallint NOT NULL,
  lifecycle public.expense_status NOT NULL,
  participant_user_ids uuid[] NOT NULL CHECK (cardinality(participant_user_ids) BETWEEN 1 AND 50),
  money_ct bytea NOT NULL CHECK (octet_length(money_ct) BETWEEN 1 AND 4096),
  content_ct bytea NOT NULL CHECK (octet_length(content_ct) BETWEEN 1 AND 65536),
  content_hash bytea GENERATED ALWAYS AS (extensions.digest(content_ct, 'sha256')) STORED
    CHECK (octet_length(content_hash) = 32),
  prev_hash bytea NOT NULL CHECK (octet_length(prev_hash) = 32),
  signature bytea NOT NULL CHECK (octet_length(signature) = 64),
  version_hash bytea NOT NULL CHECK (octet_length(version_hash) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (expense_id, version_no),
  UNIQUE (group_id, seq)
);

CREATE INDEX ledger_expense_versions_participants_idx
  ON public.ledger_expense_versions USING gin (participant_user_ids);

CREATE TABLE public.ledger_settlements (
  id uuid PRIMARY KEY,
  operation_id uuid NOT NULL UNIQUE,
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  seq bigint NOT NULL CHECK (seq >= 1),
  from_kind public.participant_kind NOT NULL,
  from_id uuid NOT NULL,
  to_user_id uuid NOT NULL REFERENCES public.users(id),
  author_id uuid NOT NULL REFERENCES public.users(id),
  author_generation integer NOT NULL CHECK (author_generation >= 1),
  epoch integer NOT NULL CHECK (epoch >= 1),
  schema_version smallint NOT NULL,
  money_ct bytea NOT NULL CHECK (octet_length(money_ct) BETWEEN 1 AND 1024),
  signature bytea NOT NULL CHECK (octet_length(signature) = 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  void_seq bigint CHECK (void_seq IS NULL OR void_seq >= 1),
  void_author_id uuid REFERENCES public.users(id),
  void_author_generation integer CHECK (void_author_generation IS NULL OR void_author_generation >= 1),
  void_signature bytea CHECK (void_signature IS NULL OR octet_length(void_signature) = 64),
  voided_at timestamptz,
  UNIQUE (group_id, seq),
  UNIQUE (group_id, void_seq),
  CONSTRAINT ledger_settlements_void_complete CHECK (
    (void_seq IS NULL AND void_author_id IS NULL AND void_author_generation IS NULL
      AND void_signature IS NULL AND voided_at IS NULL)
    OR (void_seq IS NOT NULL AND void_author_id IS NOT NULL AND void_author_generation IS NOT NULL
      AND void_signature IS NOT NULL AND voided_at IS NOT NULL)
  ),
  CONSTRAINT ledger_settlements_not_self CHECK (from_id <> to_user_id)
);

CREATE TABLE public.ledger_guests (
  id uuid PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  created_in_expense_id uuid NOT NULL REFERENCES public.ledger_expenses(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_by uuid REFERENCES public.users(id),
  claimed_at timestamptz,
  claimed_seq bigint,
  CONSTRAINT ledger_guests_claim_state CHECK (
    (claimed_by IS NULL) = (claimed_at IS NULL)
    AND (claimed_seq IS NULL OR claimed_by IS NOT NULL)
  ),
  UNIQUE (group_id, claimed_seq)
);

CREATE INDEX ledger_guests_group_claimed_idx
  ON public.ledger_guests (group_id, claimed_seq) WHERE claimed_by IS NOT NULL;

CREATE INDEX ledger_guests_created_in_expense_idx
  ON public.ledger_guests (created_in_expense_id);

CREATE TABLE public.ledger_membership_facts (
  group_id uuid NOT NULL,
  seq bigint NOT NULL CHECK (seq >= 1),
  user_id uuid NOT NULL,
  change text NOT NULL CHECK (change IN ('invited', 'accepted', 'departed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, seq)
);

ALTER TABLE public.ledger_expenses ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ledger_expense_versions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ledger_settlements ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ledger_guests ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.ledger_membership_facts ENABLE ROW LEVEL SECURITY;

CREATE INDEX ledger_expense_versions_group_author_idx
  ON public.ledger_expense_versions (group_id, author_id);

CREATE INDEX ledger_settlements_group_author_idx
  ON public.ledger_settlements (group_id, author_id);

CREATE INDEX ledger_settlements_group_void_author_idx
  ON public.ledger_settlements (group_id, void_author_id)
  WHERE void_author_id IS NOT NULL;

ALTER TABLE public.ledger_expense_versions
  ADD COLUMN guest_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD CONSTRAINT ledger_expense_versions_participant_count
    CHECK (cardinality(participant_user_ids) + cardinality(guest_ids) <= 50) NOT VALID;

ALTER TABLE public.ledger_expense_versions
  ADD COLUMN room_bill_ct bytea;

ALTER TABLE public.ledger_expense_versions
  ADD CONSTRAINT ledger_expense_versions_room_bill_bounds
    CHECK (room_bill_ct IS NULL OR octet_length(room_bill_ct) BETWEEN 1 AND 65536) NOT VALID;

ALTER TABLE public.ledger_settlements
  ADD COLUMN allow_overpay boolean NOT NULL DEFAULT false;

ALTER TABLE public.ledger_settlements
  ALTER COLUMN allow_overpay DROP DEFAULT;

ALTER TABLE public.ledger_membership_facts
  ADD CONSTRAINT ledger_membership_facts_group_id_fkey
    FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE NOT VALID;

REVOKE ALL ON public.ledger_expenses FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.ledger_expense_versions FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.ledger_settlements FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.ledger_guests FROM PUBLIC, anon, authenticated;

REVOKE ALL ON public.ledger_membership_facts FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ledger_expenses TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ledger_expense_versions TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ledger_settlements TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ledger_guests TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ledger_membership_facts TO service_role;
