SET lock_timeout = '5s';

ALTER TABLE guest_credentials.ledger_claim_tokens
  VALIDATE CONSTRAINT ledger_claim_tokens_guest_fk,
  VALIDATE CONSTRAINT ledger_claim_tokens_creator_fk,
  VALIDATE CONSTRAINT ledger_claim_tokens_shape;

ALTER TABLE public.ledger_guests VALIDATE CONSTRAINT ledger_guests_claim_seq_state;
