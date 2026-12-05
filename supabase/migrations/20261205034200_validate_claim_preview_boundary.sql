SET lock_timeout = '5s';

ALTER TABLE guest_credentials.ledger_claim_tokens VALIDATE CONSTRAINT ledger_claim_tokens_preview_schema_check;

ALTER TABLE guest_credentials.ledger_claim_tokens VALIDATE CONSTRAINT ledger_claim_tokens_preview_schema_v2_check;
