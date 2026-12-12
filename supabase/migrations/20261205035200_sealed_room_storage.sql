SET lock_timeout = '5s';

ALTER TABLE public.assignment_rooms
  ADD COLUMN header_ct bytea,
  ADD COLUMN summary_ct bytea,
  ADD CONSTRAINT assignment_rooms_representation_valid CHECK (
    (
      header IS NOT NULL
      AND header_ct IS NULL
      AND summary_ct IS NULL
    )
    OR (
      header IS NULL
      AND header_ct IS NOT NULL
      AND summary_ct IS NOT NULL
      AND pg_catalog.octet_length(header_ct) BETWEEN 29 AND 2048
      AND pg_catalog.octet_length(summary_ct) BETWEEN 29 AND 2048
      AND (
        group_target = '{"kind":"new"}'::jsonb
        OR (
          group_target ? 'kind'
          AND group_target ? 'groupId'
          AND pg_catalog.jsonb_typeof(group_target->'kind') = 'string'
          AND group_target->>'kind' = 'existing'
          AND pg_catalog.jsonb_typeof(group_target->'groupId') = 'string'
          AND (group_target->>'groupId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
          AND (group_target - 'kind' - 'groupId') = '{}'::jsonb
        )
      )
    )
  ) NOT VALID;

ALTER TABLE public.assignment_room_items
  ADD COLUMN draft_ct bytea,
  ADD CONSTRAINT assignment_room_items_representation_valid CHECK (
    (
      description IS NOT NULL
      AND unit_price_cents IS NOT NULL
      AND total_price_cents IS NOT NULL
      AND draft_ct IS NULL
    )
    OR (
      description IS NULL
      AND unit_price_cents IS NULL
      AND total_price_cents IS NULL
      AND icon IS NULL
      AND draft_ct IS NOT NULL
      AND pg_catalog.octet_length(draft_ct) BETWEEN 29 AND 2048
    )
  ) NOT VALID;

ALTER TABLE public.assignment_room_participants
  ADD COLUMN person_ct bytea,
  ADD COLUMN identity_erased_at timestamptz,
  ADD CONSTRAINT assignment_room_participants_representation_valid CHECK (
    (
      display_name IS NOT NULL
      AND person_ct IS NULL
      AND identity_erased_at IS NULL
    )
    OR (
      display_name IS NULL
      AND person_ct IS NOT NULL
      AND pg_catalog.octet_length(person_ct) BETWEEN 29 AND 2048
      AND identity_erased_at IS NULL
    )
    OR (
      display_name IS NULL
      AND person_ct IS NULL
      AND identity_erased_at IS NOT NULL
      AND removed_at IS NOT NULL
    )
  ) NOT VALID;
