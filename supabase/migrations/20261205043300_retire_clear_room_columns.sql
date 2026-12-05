SET lock_timeout = '5s';

ALTER TABLE public.assignment_rooms DROP CONSTRAINT assignment_rooms_expense_id_fkey RESTRICT;

ALTER TABLE public.group_events DROP CONSTRAINT group_events_expense_id_fkey RESTRICT;

ALTER TABLE public.group_events DROP CONSTRAINT group_events_settlement_id_fkey RESTRICT;

-- supersedes: public.assignment_rooms.expense_id introduced 20260919110001
ALTER TABLE public.assignment_rooms DROP COLUMN expense_id RESTRICT;

-- supersedes: public.assignment_room_participants.expense_participant_index introduced 20260919110001
ALTER TABLE public.assignment_room_participants DROP COLUMN expense_participant_index RESTRICT;

-- supersedes: public.group_events.expense_id introduced 20260914000300
ALTER TABLE public.group_events DROP COLUMN expense_id RESTRICT;

-- supersedes: public.group_events.settlement_id introduced 20260914000300
ALTER TABLE public.group_events DROP COLUMN settlement_id RESTRICT;

ALTER TABLE public.assignment_room_items
  DROP CONSTRAINT assignment_room_items_line_total_exact,
  DROP CONSTRAINT assignment_room_items_icon_key;

-- supersedes: public.assignment_room_items.description introduced 20260919110001
ALTER TABLE public.assignment_room_items DROP COLUMN description;

-- supersedes: public.assignment_room_items.unit_price_cents introduced 20260919110001
ALTER TABLE public.assignment_room_items DROP COLUMN unit_price_cents;

-- supersedes: public.assignment_room_items.total_price_cents introduced 20260919110001
ALTER TABLE public.assignment_room_items DROP COLUMN total_price_cents;

-- supersedes: public.assignment_room_items.icon introduced 20260927140100
ALTER TABLE public.assignment_room_items DROP COLUMN icon;

-- supersedes: public.assignment_rooms.header introduced 20260919110001
ALTER TABLE public.assignment_rooms DROP COLUMN header;

-- supersedes: public.assignment_room_participants.display_name introduced 20260919110001
ALTER TABLE public.assignment_room_participants DROP COLUMN display_name;
