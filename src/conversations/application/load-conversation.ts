import { useAppStore } from "@/store/app-store";
import { conversationReadKey } from "@/store/read-keys";
import type { Conversation, GroupEvent, LedgerEvent } from "@/conversations/domain/message";
import {
  contentsWhileLocked,
  eventContext,
  type EventContext,
  storedEvents,
} from "@/conversations/application/open-events";
import { currentViewerId } from "@/ledger/application/ready-ledger";
import { acceptedIn } from "@/groups/domain/membership";
import { openChatRows } from "@/groups/application/open-messages";
import { beginRead, fenceRead, isCurrentRead, trackedRead } from "@/store/read-status";
import { readSealedConversation } from "@/conversations/infrastructure/chat-rpc";
import type { SealedRoomSummary } from "@/rooms/infrastructure/sealed-room-wire";
import { openListedSummaries } from "@/rooms/application/open-listed-rooms";
import type { PageCursor } from "@/shared/kernel/page";
import type { AssignmentRoomSummary, AssignmentRoomAccessEntry } from "@/rooms/domain/room";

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
      const page = await readSealedConversation(groupId, cursors);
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

/** Reads the newest page again when the chat is on this device and its group has events it does not show. */
export function loadNewEvents(groupId: string): void {
  const loaded = (useAppStore.getState().conversations[groupId]?.messages.length ?? 0) > 0;
  if (loaded) void loadConversation(groupId);
}

export interface ConversationPageCursors {
  messageBefore: PageCursor | null;
  eventBefore: PageCursor | null;
}

export function openConversationRooms(events: Conversation["events"]): Promise<AssignmentRoomSummary[]> {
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
  rooms: AssignmentRoomSummary[];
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
  const access: AssignmentRoomAccessEntry[] = [];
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
