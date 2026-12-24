import type { ChatMessage, ChatLastMessage } from "@/groups/domain/message";

export function lockedChat(row: ChatMessage | ChatLastMessage | null | undefined): boolean {
  return row !== null && row !== undefined && "status" in row && row.status === "locked";
}
