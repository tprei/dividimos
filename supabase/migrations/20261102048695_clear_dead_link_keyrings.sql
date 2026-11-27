-- Retires sealed keyrings that dead links still hold: inactive, expired, or exhausted.
-- Rows without a blob are not matched, so a re-run changes nothing.

UPDATE public.group_invite_links
SET is_active = false, sealed_keyring = NULL
WHERE sealed_keyring IS NOT NULL
  AND (
    NOT is_active
    OR (expires_at IS NOT NULL AND expires_at <= now())
    OR (max_uses IS NOT NULL AND use_count >= max_uses)
  );
