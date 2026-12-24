import { fail } from "@/shared/kernel/wire";
import {
  decodeSealedLedgerConversation,
  type SealedLedgerConversation,
} from "@/conversations/infrastructure/conversation-wire";
import { rpc, type SealedConversationArgs } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import type { ConversationPageCursors } from "@/conversations/application/load-conversation";

export function sealedConversationArgs(
  groupId: string,
  cursors?: ConversationPageCursors,
): SealedConversationArgs {
  const eventBefore = cursors?.eventBefore ?? null;
  const eventId = eventBefore === null ? null : Number(eventBefore.id);
  if (eventId !== null && (!Number.isSafeInteger(eventId) || eventId < 1 || String(eventId) !== eventBefore?.id)) {
    throw new RequestError("invalid_argument");
  }
  return {
    p_group_id: groupId,
    p_message_before_created_at: cursors?.messageBefore?.createdAt ?? null,
    p_message_before_id: cursors?.messageBefore?.id ?? null,
    p_event_before_created_at: eventBefore?.createdAt ?? null,
    p_event_before_id: eventId,
    p_limit: 50,
    p_chat_version: 1,
  };
}

export async function readSealedConversation(
  groupId: string,
  cursors?: ConversationPageCursors,
): Promise<SealedLedgerConversation> {
  return rpc("get_ledger_conversation", sealedConversationArgs(groupId, cursors), (raw) => {
    const page = decodeSealedLedgerConversation(raw);
    if (!page.ok) return page;
    const message = page.value.messages.findIndex((row) => row.groupId !== groupId);
    if (message !== -1) return fail(["messages", message, "groupId"]);
    const event = page.value.events.findIndex((row) => row.groupId !== groupId);
    if (event !== -1) return fail(["events", event, "groupId"]);
    return page;
  });
}

