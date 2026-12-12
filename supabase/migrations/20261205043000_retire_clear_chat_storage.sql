SET lock_timeout = '5s';

-- supersedes: public.report_content introduced 20260928120100
DROP FUNCTION public.report_content(uuid, uuid, text, uuid, text) RESTRICT;

-- supersedes: public.send_message introduced 20260914001500
DROP FUNCTION public.send_message(uuid, uuid, text) RESTRICT;

-- supersedes: public.ledger_chat_message_json introduced 20260914000800
DROP FUNCTION public.ledger_chat_message_json(uuid) RESTRICT;

-- supersedes: public.chat_messages.content introduced 20260914000300
ALTER TABLE public.chat_messages DROP COLUMN content RESTRICT;
