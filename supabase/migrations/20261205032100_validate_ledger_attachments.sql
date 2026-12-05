SET lock_timeout = '5s';

ALTER TABLE public.group_events VALIDATE CONSTRAINT group_events_ledger_expense_fk;

ALTER TABLE public.group_events VALIDATE CONSTRAINT group_events_ledger_settlement_fk;

ALTER TABLE public.ledger_expense_versions VALIDATE CONSTRAINT ledger_expense_versions_participant_count;

ALTER TABLE public.assignment_rooms
  VALIDATE CONSTRAINT assignment_rooms_ledger_expense_fk,
  VALIDATE CONSTRAINT assignment_rooms_room_key_epoch_positive,
  VALIDATE CONSTRAINT assignment_rooms_room_key_bounds,
  VALIDATE CONSTRAINT assignment_rooms_room_key_pair,
  VALIDATE CONSTRAINT assignment_rooms_room_owner_key_bounds,
  VALIDATE CONSTRAINT assignment_rooms_guest_keyring_bounds,
  VALIDATE CONSTRAINT assignment_rooms_guest_keyring_epoch_positive,
  VALIDATE CONSTRAINT assignment_rooms_guest_keyring_pair;

ALTER TABLE public.assignment_room_participants
  VALIDATE CONSTRAINT assignment_room_participants_ledger_guest_fk;

ALTER TABLE public.ledger_expense_versions
  VALIDATE CONSTRAINT ledger_expense_versions_room_bill_bounds;
