SET lock_timeout = '5s';

ALTER TABLE public.chat_messages
  ADD COLUMN ct bytea,
  ADD COLUMN epoch integer,
  ADD COLUMN sender_generation integer,
  ADD COLUMN commitment bytea,
  ADD COLUMN signature bytea;

ALTER TABLE public.chat_messages
  ADD CONSTRAINT chat_messages_group_epoch_fk
    FOREIGN KEY (group_id, epoch) REFERENCES public.group_epochs (group_id, epoch) NOT VALID;

ALTER TABLE public.chat_messages
  ADD CONSTRAINT chat_messages_sender_generation_fk
    FOREIGN KEY (sender_id, sender_generation)
    REFERENCES public.account_keys (user_id, generation) NOT VALID;

CREATE INDEX chat_messages_group_sender_sealed_idx
  ON public.chat_messages (group_id, sender_id)
  WHERE ct IS NOT NULL;
