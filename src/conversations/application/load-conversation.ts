import { useAppStore } from "@/store/app-store";
import { conversationReadKey } from "@/store/read-keys";
import type {
  Conversation,
  ConversationPageCursors,
  GroupEvent,
  LedgerEvent,
} from "@/conversations/domain/message";
import {
  contentsWhileLocked,
  eventContext,
  type EventContext,
  storedEvents,
} from "@/conversations/application/open-events";
import { hasLoadedHistory } from "@/conversations/domain/chat-history";
import { currentViewerId } from "@/ledger/application/ready-ledger";
import { isAcceptedMember } from "@/groups/domain/membership";
import { openChatRows } from "@/groups/application/open-messages";
import { beginRead, fenceRead, isCurrentRead, trackedRead } from "@/store/read-status";
import { readSealedConversation } from "@/conversations/infrastructure/chat-rpc";
import type { SealedRoomSummary, RoomSummary, RoomAccessEntry } from "@/rooms/domain/room";
import { openListedSummaries } from "@/rooms/application/open-listed-rooms";
import { settleAccountKeys } from "@/keys/application/unlock-account";

async function conversationEvents(groupId: string, events: readonly LedgerEvent[]): Promise<GroupEvent[]> {
  const viewerId = await currentViewerId();
  const ledgered = events.some(({ ledgerPosition }) => ledgerPosition !== null)
    && isAcceptedMember(useAppStore.getState().groups[groupId]?.members, viewerId);
  const contexts = new Map<string, EventContext>();
  if (ledgered) contexts.set(groupId, await eventContext(viewerId, groupId, events, contentsWhileLocked));
  return storedEvents(events, contexts);
}

function conversationScope(groupId: string): () => boolean {
  const start = useAppStore.getState();
  const viewerId = start.me?.id;
  const known = start.groups[groupId] !== undefined;
  const accepted = viewerId !== undefined && isAcceptedMember(start.groups[groupId]?.members, viewerId);
  const blocked = start.blockedUsers;
  return () => {
    const now = useAppStore.getState();
    if (now.me?.id !== viewerId) return false;
    if (known && now.groups[groupId] === undefined) return false;
    if (accepted && viewerId !== undefined && !isAcceptedMember(now.groups[groupId]?.members, viewerId)) return false;
    const kept = new Set(now.blockedUsers.map(({ id }) => id));
    return blocked.every(({ id }) => kept.has(id));
  };
}

export async function loadConversation(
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

/** Reads the newest page again when the chat's history is on this device and its group has events it does not show. */
export function loadNewEvents(groupId: string): void {
  if (!hasLoadedHistory(useAppStore.getState().conversations[groupId])) return;
  void loadConversation(groupId).catch(() => useAppStore.getState().setConversationReconcile(groupId, "error"));
}

export function openConversationRooms(events: Conversation["events"]): Promise<RoomSummary[]> {
  const wires: SealedRoomSummary[] = [];
  for (const event of events) {
    if (event.assignmentRoom === undefined || event.assignmentRoom === null) continue;
    wires.push(event.assignmentRoom);
  }
  return openListedSummaries(wires);
}

export function publishConversation(input: {
  groupId: string;
  cursors?: ConversationPageCursors;
  conversation: Conversation;
  rooms: RoomSummary[];
}): void {
  useAppStore
    .getState()
    .applyConversation(input.groupId, {
      kind: input.cursors === undefined ? "head" : "older",
      envelope: input.conversation,
    });
  if (input.rooms.length > 0) {
    useAppStore.getState().applyAssignmentRoomSummaries(input.rooms);
  }
  const access: RoomAccessEntry[] = [];
  for (const event of input.conversation.events) {
    if (event.assignmentRoom === undefined || event.assignmentRoom === null) continue;
    if (event.assignmentRoomAccess !== undefined) {
      access.push({ roomId: event.assignmentRoom.id, access: event.assignmentRoomAccess });
    }
  }
  if (access.length > 0) {
    useAppStore.getState().setAssignmentRoomAccess(access);
  }
}
