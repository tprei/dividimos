SET lock_timeout = '5s';

ALTER TABLE public.chat_messages VALIDATE CONSTRAINT chat_messages_group_epoch_fk;

ALTER TABLE public.chat_messages VALIDATE CONSTRAINT chat_messages_sender_generation_fk;
