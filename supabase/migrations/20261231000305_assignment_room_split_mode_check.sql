SET lock_timeout = '5s';

ALTER TABLE public.assignment_room_items
  VALIDATE CONSTRAINT assignment_room_items_split_mode_check;
