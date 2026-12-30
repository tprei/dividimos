-- Records the tokens of links issued before 20261231000410 and 20261231000420 started recording their own. A guest
-- link that was already replaced, and a link of a group that was already deleted, left no digest to record.
-- Safe to run again.
INSERT INTO guest_credentials.used_link_tokens (token_digest)
SELECT extensions.digest(convert_to(left(l.token, 8), 'utf8'), 'sha256') FROM public.group_invite_links l
UNION
SELECT t.token_digest FROM guest_credentials.ledger_claim_tokens t
ON CONFLICT DO NOTHING;
