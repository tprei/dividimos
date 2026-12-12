SET lock_timeout = '5s';

ALTER TABLE public.group_events ADD COLUMN ledger_expense_id uuid;

ALTER TABLE public.group_events ADD COLUMN ledger_settlement_id uuid;

ALTER TABLE public.group_events ADD CONSTRAINT group_events_ledger_expense_fk
  FOREIGN KEY (ledger_expense_id) REFERENCES public.ledger_expenses(id) ON DELETE SET NULL NOT VALID;

ALTER TABLE public.group_events ADD CONSTRAINT group_events_ledger_settlement_fk
  FOREIGN KEY (ledger_settlement_id) REFERENCES public.ledger_settlements(id) ON DELETE SET NULL NOT VALID;

CREATE INDEX group_events_ledger_expense_idx
  ON public.group_events (ledger_expense_id)
  WHERE ledger_expense_id IS NOT NULL;

CREATE INDEX group_events_ledger_settlement_idx
  ON public.group_events (ledger_settlement_id)
  WHERE ledger_settlement_id IS NOT NULL;

ALTER TABLE public.group_events ADD COLUMN ledger_seq bigint;

ALTER TABLE public.assignment_rooms
  ADD COLUMN ledger_expense_id uuid,
  ADD COLUMN room_key_epoch integer,
  ADD COLUMN room_key_ct bytea,
  ADD COLUMN room_owner_key_ct bytea,
  ADD COLUMN guest_keyring_ct bytea,
  ADD COLUMN guest_keyring_epoch integer;

ALTER TABLE public.assignment_rooms
  ADD CONSTRAINT assignment_rooms_ledger_expense_key UNIQUE (ledger_expense_id),
  ADD CONSTRAINT assignment_rooms_ledger_expense_fk
    FOREIGN KEY (ledger_expense_id) REFERENCES public.ledger_expenses(id) ON DELETE CASCADE
    NOT VALID,
  ADD CONSTRAINT assignment_rooms_room_key_epoch_positive
    CHECK (room_key_epoch IS NULL OR room_key_epoch >= 1) NOT VALID,
  ADD CONSTRAINT assignment_rooms_room_key_bounds
    CHECK (room_key_ct IS NULL OR octet_length(room_key_ct) BETWEEN 1 AND 256) NOT VALID,
  ADD CONSTRAINT assignment_rooms_room_key_pair
    CHECK ((room_key_ct IS NULL) = (room_key_epoch IS NULL)) NOT VALID,
  ADD CONSTRAINT assignment_rooms_room_owner_key_bounds
    CHECK (room_owner_key_ct IS NULL OR octet_length(room_owner_key_ct) BETWEEN 1 AND 256) NOT VALID,
  ADD CONSTRAINT assignment_rooms_guest_keyring_bounds
    CHECK (guest_keyring_ct IS NULL OR octet_length(guest_keyring_ct) BETWEEN 1 AND 65536) NOT VALID,
  ADD CONSTRAINT assignment_rooms_guest_keyring_epoch_positive
    CHECK (guest_keyring_epoch IS NULL OR guest_keyring_epoch >= 1) NOT VALID,
  ADD CONSTRAINT assignment_rooms_guest_keyring_pair
    CHECK ((guest_keyring_ct IS NULL) = (guest_keyring_epoch IS NULL)) NOT VALID;

ALTER TABLE public.assignment_room_participants
  ADD COLUMN ledger_guest_id uuid;

ALTER TABLE public.assignment_room_participants
  ADD CONSTRAINT assignment_room_participants_ledger_guest_fk
    FOREIGN KEY (ledger_guest_id) REFERENCES public.ledger_guests(id) ON DELETE SET NULL
    NOT VALID;

ALTER TABLE public.ledger_membership_facts
  VALIDATE CONSTRAINT ledger_membership_facts_group_id_fkey;
