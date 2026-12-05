SET lock_timeout = '5s';

ALTER TABLE public.chat_messages
  ADD CONSTRAINT chat_messages_sealed_only CHECK (
    (
      erased_at IS NULL
      AND ct IS NOT NULL AND epoch IS NOT NULL AND sender_generation IS NOT NULL
      AND commitment IS NOT NULL AND signature IS NOT NULL
      AND epoch >= 1 AND sender_generation >= 1
      AND octet_length(ct) BETWEEN 62 AND 8192
      AND octet_length(commitment) = 32 AND octet_length(signature) = 64
    )
    OR (
      erased_at IS NOT NULL
      AND ct IS NULL AND epoch IS NULL AND sender_generation IS NULL
      AND commitment IS NULL AND signature IS NULL
    )
  ) NOT VALID;
