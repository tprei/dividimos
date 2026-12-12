SET lock_timeout = '5s';

ALTER TABLE public.chat_messages DROP CONSTRAINT chat_messages_erasure_valid RESTRICT;
