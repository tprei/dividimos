import type { SealedRoomSummary } from "@/lib/ledger/decode-sealed-room";
import { useAppStore } from "@/stores/app-store";
import type { AssignmentRoomAccessEntry, AssignmentRoomSummary, LockedAssignmentRoomSummary, OpenedAssignmentRoomSummary } from "@/types/assignment-room";
import type { Conversation, PageCursor } from "@/types/ledger";
import { LedgerError } from "./errors";
import { openListedRoomSummary } from "./sealed-room-summary";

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

type ListedRoomSummary = OpenedAssignmentRoomSummary | LockedAssignmentRoomSummary;

/** One opener per response: a room id repeated in the rows is opened once. */
function responseRoomOpener(): (wire: SealedRoomSummary) => Promise<ListedRoomSummary> {
  const opened = new Map<string, Promise<ListedRoomSummary>>();
  return (wire) => {
    const cached = opened.get(wire.id);
    if (cached !== undefined) return cached;
    const room = openListedRoomSummary(wire);
    opened.set(wire.id, room);
    return room;
  };
}

export function openListedSummaries(rows: readonly SealedRoomSummary[]): Promise<ListedRoomSummary[]> {
  const openRoom = responseRoomOpener();
  return Promise.all(rows.map((row) => openRoom(row)));
}

export function openListedRooms(
  rows: readonly (SealedRoomSummary & { joined: boolean })[],
): Promise<(ListedRoomSummary & { joined: boolean })[]> {
  const openRoom = responseRoomOpener();
  return Promise.all(rows.map(async (row) => ({ ...(await openRoom(row)), joined: row.joined })));
}

export function openConversationRooms(events: Conversation["events"]): Promise<ListedRoomSummary[]> {
  const wires: SealedRoomSummary[] = [];
  for (const event of events) {
    if (event.assignmentRoom === undefined || event.assignmentRoom === null) continue;
    if (!("summaryCt" in event.assignmentRoom)) continue;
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
