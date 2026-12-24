import type { EventKind } from "@/ledger/domain/event-kind";
import type { ChatEvidence } from "@/lib/ledger/decode-chat";
import type { SealedRoomSummary } from "@/lib/ledger/decode-sealed-room";
import type { UserProfile } from "@/people/domain/person";
import type { PageCursor } from "@/shared/kernel/page";
import type { AssignmentRoomAccess } from "@/types/assignment-room";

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
  actor: UserProfile | null;
  expenseTitle: string | null;
  assignmentRoom?: SealedRoomSummary | null;
  assignmentRoomAccess?: AssignmentRoomAccess;
}

export type ChatMessageIdentity = {
  id: string;
  clientId: string;
  groupId: string;
  senderId: string;
  createdAt: string;
  sender: UserProfile | null;
};

export type ChatMessage = ChatMessageIdentity & (
  | { erased: false; content: string; evidence?: ChatEvidence }
  | { erased: false; content: null; status: "locked" | "invalid" }
  | { erased: true; content: null }
);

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
