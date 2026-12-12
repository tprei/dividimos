SET lock_timeout = '5s';

ALTER TABLE public.group_invite_links
  ADD COLUMN profile_preview_ct bytea,
  ADD COLUMN profile_preview_epoch integer,
  ADD COLUMN profile_preview_revision integer,
  ADD CONSTRAINT group_invite_links_profile_preview_tuple_check CHECK (
    (
      profile_preview_ct IS NULL
      AND profile_preview_epoch IS NULL
      AND profile_preview_revision IS NULL
    ) OR (
      profile_preview_ct IS NOT NULL
      AND pg_catalog.octet_length(profile_preview_ct) BETWEEN 29 AND 184320
      AND profile_preview_epoch IS NOT NULL AND profile_preview_epoch >= 1
      AND profile_preview_revision IS NOT NULL AND profile_preview_revision >= 1
    )
  ) NOT VALID;
