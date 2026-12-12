SET lock_timeout = '5s';

ALTER TABLE public.groups
  ADD CONSTRAINT groups_profile_presence_check CHECK (
    (
      kind = 'dm' AND profile_ct IS NULL AND profile_epoch IS NULL AND profile_revision IS NULL
      AND profile_photo_id IS NULL AND profile_photo_ct IS NULL
    ) OR (
      kind = 'group' AND profile_ct IS NOT NULL AND profile_epoch IS NOT NULL AND profile_revision IS NOT NULL
    )
  ) NOT VALID;
