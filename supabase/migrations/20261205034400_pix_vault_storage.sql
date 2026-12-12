SET lock_timeout = '5s';

ALTER TABLE public.users ADD COLUMN pix_ct bytea;

ALTER TABLE public.users
  ADD CONSTRAINT users_pix_ct_bounds CHECK (
    pix_ct IS NULL OR octet_length(pix_ct) BETWEEN 1 AND 1024
  ) NOT VALID;

CREATE TABLE public.group_member_pix (
  group_id uuid NOT NULL,
  user_id uuid NOT NULL,
  epoch integer NOT NULL,
  ct bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id),
  FOREIGN KEY (group_id, epoch) REFERENCES public.group_epochs(group_id, epoch) ON DELETE CASCADE,
  FOREIGN KEY (group_id, user_id) REFERENCES public.group_members(group_id, user_id) ON DELETE CASCADE
);

ALTER TABLE public.group_member_pix
  ADD CONSTRAINT group_member_pix_ct_bounds CHECK (octet_length(ct) BETWEEN 1 AND 1024) NOT VALID;

ALTER TABLE public.group_member_pix ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.group_member_pix FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE public.group_member_pix TO service_role;
