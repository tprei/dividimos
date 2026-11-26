SET lock_timeout = '5s';

-- A group epoch carries either its full creator proof or none of it; rows written before this change carry none.

ALTER TABLE public.group_epochs
  ADD COLUMN commitment bytea,
  ADD COLUMN signature bytea,
  ADD COLUMN creator_generation integer;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_commitment_size
    CHECK (commitment IS NULL OR octet_length(commitment) = 32) NOT VALID;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_signature_size
    CHECK (signature IS NULL OR octet_length(signature) = 64) NOT VALID;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_creator_generation_positive
    CHECK (creator_generation IS NULL OR creator_generation >= 1) NOT VALID;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_proof_presence
    CHECK (
      (commitment IS NULL AND signature IS NULL AND creator_generation IS NULL)
      OR (commitment IS NOT NULL AND signature IS NOT NULL AND creator_generation IS NOT NULL)
    ) NOT VALID;

ALTER TABLE public.group_epochs
  ADD CONSTRAINT group_epochs_creator_key_fk
    FOREIGN KEY (created_by, creator_generation)
    REFERENCES public.account_keys (user_id, generation) NOT VALID;
