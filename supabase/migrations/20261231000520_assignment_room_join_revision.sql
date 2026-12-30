SET lock_timeout = '5s';

ALTER TABLE guest_credentials.assignment_room_access
  ADD COLUMN join_revision bigint NOT NULL DEFAULT 1;
