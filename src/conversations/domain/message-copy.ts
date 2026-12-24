import type { ChatLastMessage } from "@/groups/domain/message";

export const CHAT_MESSAGE_LABELS = {
  erased: "Mensagem apagada",
  locked: "Mensagem protegida neste aparelho",
  invalid: "Não foi possível verificar esta mensagem",
} as const;

export function chatMessageText(message: ChatLastMessage): string {
  if (message.erased) return CHAT_MESSAGE_LABELS.erased;
  return message.content === null ? CHAT_MESSAGE_LABELS[message.status] : message.content;
}
