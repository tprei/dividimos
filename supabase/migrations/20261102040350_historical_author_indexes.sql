-- get_account_keys looks up whether a user authored any fact in each of the
-- caller's groups; these indexes keep that probe from scanning a group's facts.

SET lock_timeout = '5s';

CREATE INDEX ledger_expense_versions_group_author_idx
  ON public.ledger_expense_versions (group_id, author_id);

CREATE INDEX ledger_settlements_group_author_idx
  ON public.ledger_settlements (group_id, author_id);

CREATE INDEX ledger_settlements_group_void_author_idx
  ON public.ledger_settlements (group_id, void_author_id)
  WHERE void_author_id IS NOT NULL;
