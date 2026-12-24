import type { ChatMessage } from "@/groups/domain/message";
import type { EventKind } from "@/ledger/domain/event-kind";
import type { BillMoney, PaymentOutcome } from "@/ledger/domain/event-money";
import type { SealedRoomSummary, RoomAccess } from "@/rooms/domain/room";
import type { Person } from "@/people/domain/person";
import type { PageCursor } from "@/shared/kernel/page";

export interface GroupEvent {
  id: number;
  groupId: string;
  actorId: string | null;
  kind: EventKind;
  expenseId: string | null;
  settlementId: string | null;
  subjectUserId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
  actor: Person | null;
  expenseTitle: string | null;
  /** The bill as this event left it. Absent until this device can read it. */
  bill?: BillMoney;
  /** What the payment cleared when it was made. Absent when it left a debt. */
  clears?: PaymentOutcome;
  assignmentRoom?: SealedRoomSummary | null;
  assignmentRoomAccess?: RoomAccess;
}

export interface ConversationReadWatermark {
  lastReadAt: string;
  lastReadMessageId: string;
}

export interface Conversation {
  messages: ChatMessage[];
  messageCursor: PageCursor | null;
  messagesComplete: boolean;
  events: GroupEvent[];
  eventCursor: PageCursor | null;
  eventsComplete: boolean;
  readWatermark: ConversationReadWatermark | null;
}

export type LedgerPosition = { seq: number; versionNo: number | null };

export type LedgerEvent = Omit<GroupEvent, "expenseTitle"> & { ledgerPosition: LedgerPosition | null };

export type LedgerConversation = Omit<Conversation, "events"> & { events: LedgerEvent[] };

export interface ConversationPageCursors {
  messageBefore: PageCursor | null;
  eventBefore: PageCursor | null;
}
