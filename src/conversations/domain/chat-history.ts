import type { ConversationState } from "@/conversations/domain/conversation-state";
import type { ResourceReadState } from "@/shared/kernel/read-state";

export function hasLoadedHistory(conversation: ConversationState | undefined): boolean {
  if (conversation === undefined) return false;
  return (
    conversation.reconcile.status === "ready" ||
    conversation.messagesComplete ||
    conversation.messageCursor !== null
  );
}

export function isHistoryPending(
  conversation: ConversationState | undefined,
  read: ResourceReadState,
): boolean {
  if (read.status === "error" || conversation?.reconcile.status === "error" || hasLoadedHistory(conversation)) {
    return false;
  }
  return read.status !== "ready" || conversation?.reconcile.status === "loading";
}
