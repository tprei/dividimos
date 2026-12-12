import { fail } from "@/lib/ledger/decode-expense";
import {
  decodeSealedGroupLedgerMetadata,
  decodeSealedLedgerBootstrap,
  type SealedGroupLedgerMetadata,
  type SealedLedgerBootstrap,
} from "@/lib/ledger/decode-group-overview";
import {
  decodeSealedLedgerConversation,
  type SealedLedgerConversation,
} from "@/lib/ledger/decode-sealed-conversation";
import { rpc, type SealedConversationArgs } from "./client";
import { LedgerError } from "./errors";
import type { ConversationPageCursors } from "./read-publish";

export function sealedConversationArgs(
  groupId: string,
  cursors?: ConversationPageCursors,
): SealedConversationArgs {
  const eventBefore = cursors?.eventBefore ?? null;
  const eventId = eventBefore === null ? null : Number(eventBefore.id);
  if (eventId !== null && (!Number.isSafeInteger(eventId) || eventId < 1 || String(eventId) !== eventBefore?.id)) {
    throw new LedgerError("invalid_argument");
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

export function readSealedGroupMetadata(groupId: string): Promise<SealedGroupLedgerMetadata> {
  return rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 }, (raw) => {
    const metadata = decodeSealedGroupLedgerMetadata(raw);
    return metadata.ok && metadata.value.group.id !== groupId ? fail(["group", "id"]) : metadata;
  });
}

export function readSealedBootstrap(): Promise<SealedLedgerBootstrap> {
  return rpc("bootstrap_ledger", { p_chat_version: 1 }, decodeSealedLedgerBootstrap);
}
