SET lock_timeout = '5s';

ALTER TABLE public.groups ADD COLUMN dm_closed_at timestamptz NULL;

ALTER TABLE public.group_epochs
  VALIDATE CONSTRAINT group_epochs_commitment_size;

ALTER TABLE public.group_epochs
  VALIDATE CONSTRAINT group_epochs_signature_size;

ALTER TABLE public.group_epochs
  VALIDATE CONSTRAINT group_epochs_creator_generation_positive;

ALTER TABLE public.group_epochs
  VALIDATE CONSTRAINT group_epochs_proof_presence;

ALTER TABLE public.group_epochs
  VALIDATE CONSTRAINT group_epochs_creator_key_fk;

ALTER TABLE public.groups
  ADD COLUMN profile_ct bytea,
  ADD COLUMN profile_epoch integer,
  ADD COLUMN profile_revision integer,
  ADD COLUMN profile_photo_id uuid,
  ADD COLUMN profile_photo_ct bytea,
  ADD CONSTRAINT groups_profile_tuple_check CHECK (
    (
      profile_ct IS NULL AND profile_epoch IS NULL AND profile_revision IS NULL
      AND profile_photo_id IS NULL AND profile_photo_ct IS NULL
    ) OR (
      kind = 'group'
      AND profile_ct IS NOT NULL AND pg_catalog.octet_length(profile_ct) BETWEEN 29 AND 1024
      AND profile_epoch IS NOT NULL AND profile_epoch >= 1
      AND profile_revision IS NOT NULL AND profile_revision >= 1
      AND (
        (profile_photo_id IS NULL AND profile_photo_ct IS NULL)
        OR (
          profile_photo_id IS NOT NULL AND profile_photo_ct IS NOT NULL
          AND pg_catalog.octet_length(profile_photo_ct) BETWEEN 29 AND 131100
        )
      )
    )
  ) NOT VALID,
  ADD CONSTRAINT groups_profile_epoch_fkey
    FOREIGN KEY (id, profile_epoch) REFERENCES public.group_epochs(group_id, epoch)
    DEFERRABLE INITIALLY DEFERRED NOT VALID;

ALTER TABLE public.groups
  ADD COLUMN profile_create_digest bytea,
  ADD CONSTRAINT groups_profile_create_digest_check CHECK (
    (profile_ct IS NULL AND profile_create_digest IS NULL)
    OR (
      profile_ct IS NOT NULL
      AND profile_create_digest IS NOT NULL
      AND pg_catalog.octet_length(profile_create_digest) = 32
    )
  ) NOT VALID;
