import { conversationReadKey, useAppStore } from "@/stores/app-store";
import type { Conversation, GroupEvent, LedgerEvent } from "@/types/ledger";
import { settleAccountKeys } from "./keys";
import { contentsWhileLocked, eventContext, type EventContext, storedEvents } from "./ledger-events";
import { acceptedIn, currentViewerId } from "./ledger-read-context";
import { openChatRows } from "./open-sealed-chat";
import { beginRead, fenceRead, isCurrentRead, trackedRead } from "./read-attempt";
import { openConversationRooms, publishConversation, type ConversationPageCursors } from "./read-publish";
import { readSealedConversation } from "./sealed-chat-read";

async function conversationEvents(groupId: string, events: readonly LedgerEvent[]): Promise<GroupEvent[]> {
  const viewerId = await currentViewerId();
  const ledgered = events.some(({ ledgerPosition }) => ledgerPosition !== null)
    && acceptedIn(useAppStore.getState().groups[groupId]?.members, viewerId);
  const contexts = new Map<string, EventContext>();
  if (ledgered) contexts.set(groupId, await eventContext(groupId, events, contentsWhileLocked));
  return storedEvents(events, contexts);
}

function conversationScope(groupId: string): () => boolean {
  const start = useAppStore.getState();
  const viewerId = start.me?.id;
  const known = start.groups[groupId] !== undefined;
  const accepted = viewerId !== undefined && acceptedIn(start.groups[groupId]?.members, viewerId);
  const blocked = start.blockedUsers;
  return () => {
    const now = useAppStore.getState();
    if (now.me?.id !== viewerId) return false;
    if (known && now.groups[groupId] === undefined) return false;
    if (accepted && viewerId !== undefined && !acceptedIn(now.groups[groupId]?.members, viewerId)) return false;
    const kept = new Set(now.blockedUsers.map(({ id }) => id));
    return blocked.every(({ id }) => kept.has(id));
  };
}

export async function loadLedgerConversation(
  requested: string,
  cursors?: ConversationPageCursors,
): Promise<Conversation | null> {
  const groupId = requested.toLowerCase();
  const key = conversationReadKey(groupId);
  const attempt = beginRead(key);
  const loaded = await trackedRead(
    key,
    attempt,
    async () => {
      const stillVisible = conversationScope(groupId);
      const [page] = await Promise.all([readSealedConversation(groupId, cursors), settleAccountKeys()]);
      const [messages, events] = await Promise.all([
        openChatRows(page.messages),
        conversationEvents(groupId, page.events),
      ]);
      const rooms = await openConversationRooms(events);
      if (!stillVisible() && isCurrentRead(key, attempt)) fenceRead(key);
      return { conversation: { ...page, messages, events }, rooms };
    },
    ({ conversation, rooms }) => publishConversation({ groupId, cursors, conversation, rooms }),
  );
  return loaded === null ? null : loaded.conversation;
}
