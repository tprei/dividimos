SET lock_timeout = '5s';

ALTER TABLE public.group_invite_links
  ADD CONSTRAINT group_invite_links_active_preview_check CHECK (
    NOT is_active OR (
      profile_preview_ct IS NOT NULL AND profile_preview_epoch IS NOT NULL AND profile_preview_revision IS NOT NULL
    )
  ) NOT VALID;
