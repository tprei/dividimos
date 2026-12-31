import type { ConversationState } from "@/conversations/domain/conversation-state";
import type { Conversation, GroupEvent, LedgerEvent } from "@/conversations/domain/message";
import type { ChatLastMessage, ChatMessage } from "@/groups/domain/message";
import type { Person } from "@/people/domain/person";

type ReadableMessage = Extract<ChatMessage, { content: string }>;
type ReadableLastMessage = Extract<ChatLastMessage, { content: string }>;

export function chatMessage(
  fields: Pick<ReadableMessage, "id" | "groupId" | "content"> & Partial<ReadableMessage>,
): ReadableMessage {
  return {
    clientId: fields.id,
    senderId: fields.sender?.id ?? "user-2",
    sender: null,
    createdAt: "2026-01-01T10:00:00Z",
    erased: false,
    ...fields,
  };
}

export function lastMessage(sender: Person, content: string, createdAt = "2026-01-01T10:00:00Z"): ReadableLastMessage {
  return { senderId: sender.id, sender, createdAt, erased: false, content };
}

export function groupEvent(fields: Partial<GroupEvent> = {}): GroupEvent {
  return {
    id: 1,
    groupId: "g1",
    actorId: null,
    kind: "expense_created",
    expenseId: null,
    settlementId: null,
    subjectUserId: null,
    payload: {},
    createdAt: "2026-01-01T11:00:00Z",
    actor: null,
    expenseTitle: null,
    ...fields,
  };
}

export function ledgerEvent(fields: Partial<LedgerEvent> = {}): LedgerEvent {
  return {
    id: 1,
    groupId: "g1",
    actorId: null,
    kind: "expense_created",
    expenseId: null,
    settlementId: null,
    subjectUserId: null,
    payload: {},
    createdAt: "2026-01-01T11:00:00Z",
    actor: null,
    ledgerPosition: null,
    ...fields,
  };
}

type Page<Message, Event> = Omit<Conversation, "messages" | "events"> & { messages: Message[]; events: Event[] };

export function wholeConversation<Message = ChatMessage, Event = GroupEvent>(
  fields: Partial<Page<Message, Event>> = {},
): Page<Message, Event> {
  return {
    messages: [],
    messageCursor: null,
    messagesComplete: true,
    events: [],
    eventCursor: null,
    eventsComplete: true,
    readWatermark: null,
    ...fields,
  };
}

export function loadedConversation(fields: Partial<ConversationState> = {}): ConversationState {
  return {
    ...wholeConversation(),
    reconcile: { status: "ready", readableThroughMessageId: null },
    ...fields,
  };
}
