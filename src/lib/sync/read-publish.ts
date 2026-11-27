import { useAppStore } from "@/stores/app-store";
import type { AssignmentRoomAccessEntry, AssignmentRoomSummary } from "@/types/assignment-room";
import type { Conversation, PageCursor } from "@/types/ledger";
import { LedgerError } from "./errors";

/**
 * A denial is a verdict about the record itself, so the cached copy must not
 * outlive it; other failures keep the cache behind a retry.
 */
export function evictDeniedSettlement(settlementId: string, error: unknown): void {
  if (!(error instanceof LedgerError)) return;
  if (error.code !== "not_a_member" && error.code !== "settlement_not_found") return;
  useAppStore.getState().patch((state) => {
    if (!(settlementId in state.settlementDetails)) return {};
    const settlementDetails = { ...state.settlementDetails };
    delete settlementDetails[settlementId];
    return { settlementDetails };
  });
}

export function evictDeniedExpense(expenseId: string, error: unknown): void {
  if (!(error instanceof LedgerError)) return;
  if (error.code !== "not_a_member" && error.code !== "expense_not_found") return;
  useAppStore.getState().patch((state) => {
    if (!(expenseId in state.expenseDetails) && !(expenseId in state.assignmentRoomsByExpenseId)) return {};
    const expenseDetails = { ...state.expenseDetails };
    const assignmentRoomsByExpenseId = { ...state.assignmentRoomsByExpenseId };
    delete expenseDetails[expenseId];
    delete assignmentRoomsByExpenseId[expenseId];
    return { expenseDetails, assignmentRoomsByExpenseId };
  });
}

export interface ConversationPageCursors {
  messageBefore: PageCursor | null;
  eventBefore: PageCursor | null;
}

export function conversationArgs(groupId: string, cursors?: ConversationPageCursors) {
  return {
    p_group_id: groupId,
    p_message_before_created_at: cursors?.messageBefore?.createdAt ?? undefined,
    p_message_before_id: cursors?.messageBefore?.id ?? undefined,
    p_event_before_created_at: cursors?.eventBefore?.createdAt ?? undefined,
    p_event_before_id:
      cursors?.eventBefore === undefined || cursors.eventBefore === null
        ? undefined
        : Number(cursors.eventBefore.id),
    p_limit: 50,
  };
}

export function publishConversation(input: {
  groupId: string;
  cursors?: ConversationPageCursors;
  conversation: Conversation;
}): void {
  useAppStore
    .getState()
    .applyConversation(input.groupId, {
      kind: input.cursors === undefined ? "head" : "older",
      envelope: input.conversation,
    });
  const summaries: AssignmentRoomSummary[] = [];
  const access: AssignmentRoomAccessEntry[] = [];
  for (const event of input.conversation.events) {
    if (event.assignmentRoom === undefined || event.assignmentRoom === null) continue;
    summaries.push(event.assignmentRoom);
    if (event.assignmentRoomAccess !== undefined) {
      access.push({ roomId: event.assignmentRoom.id, access: event.assignmentRoomAccess });
    }
  }
  if (summaries.length > 0) {
    useAppStore.getState().applyAssignmentRoomSummaries(summaries);
  }
  if (access.length > 0) {
    useAppStore.getState().setAssignmentRoomAccess(access);
  }
}
