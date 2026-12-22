SET lock_timeout = '5s';

ALTER TABLE public.assignment_room_items
  ADD COLUMN split_mode text NOT NULL DEFAULT 'per_unit';

ALTER TABLE public.assignment_room_items
  ADD CONSTRAINT assignment_room_items_split_mode_check
  CHECK (split_mode IN ('per_unit', 'shared')) NOT VALID;

ALTER TABLE public.assignment_room_participants
  ADD COLUMN done_at timestamptz;
