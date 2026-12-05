import {
  decodeHostedAssignmentRooms,
  decodeOpenAssignmentRooms,
} from "@/lib/ledger/decode-assignment-room";
import { arrayOf, decodeUserProfile } from "@/lib/ledger/decode-expense";
import {
  CHARGES_READ_KEY,
  HOSTED_ASSIGNMENT_ROOMS_READ_KEY,
  MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY,
  openAssignmentRoomsReadKey,
  useAppStore,
} from "@/stores/app-store";
import type { PageCursor, UserProfile } from "@/types/ledger";
import { getAuthGeneration, rpc } from "./client";
import { LedgerError } from "./errors";
import { openListedRooms, openListedSummaries } from "./read-publish";
import { decodeConversation, decodeExpensePage, decodeGroupEvents, decodeChargePage } from "@/lib/ledger/decode";
import { decodeExpenseContext } from "@/lib/ledger/decode-assignment-room";
import { decodeSettlementDetail } from "@/lib/ledger/decode-settlement-detail";
import { decodeGroupOverviewV2 } from "@/lib/ledger/decode-group-overview";
import { decodeSharedSpending } from "@/lib/ledger/decode-expense";
import { conversationReadKey, expensePageReadKey, expenseReadKey, MY_EXPENSES_READ_KEY, groupReadKey, settlementReadKey, sharedSpendingReadKey, type ResourceReadState } from "@/stores/app-store";
import type { Conversation, ExpenseSummary, GroupSnapshot } from "@/types/ledger";
import type { AssignmentRoomAccessEntry, AssignmentRoomSummary } from "@/types/assignment-room";

export function readUserBlocks(): Promise<UserProfile[]> {
  return rpc("get_user_blocks", {}, (raw) => arrayOf(raw, [], decodeUserProfile));
}

const inFlightOpenRooms = new Map<string, Promise<void>>();
let inFlightHostedRooms: Promise<void> | null = null;
let pendingHostedRooms: Promise<void> | null = null;
let inFlightMyOpenRooms: Promise<void> | null = null;
let pendingMyOpenRooms: Promise<void> | null = null;

export function invalidateSyncReads(): void {
  readGenerations.clear();
  inFlightGroups.clear();
  pendingGroups.clear();
  inFlightExpensePages.clear();
  inFlightExpensePageOwners.clear();
  inFlightSettlements.clear();
  inFlightSharedSpending.clear();
  inFlightOpenRooms.clear();
  inFlightHostedRooms = null;
  pendingHostedRooms = null;
  inFlightMyOpenRooms = null;
  pendingMyOpenRooms = null;
}

function startOpenAssignmentRoomsRead(groupId: string): Promise<void> | null {
  const state = useAppStore.getState();
  const cached = state.groups[groupId];
  const viewerId = state.me?.id ?? null;
  const readsRooms =
    cached === undefined ||
    cached.members.some(
      (member) => member.userId === viewerId && member.status === "accepted",
    );
  if (!readsRooms) return null;
  const roomsKey = openAssignmentRoomsReadKey(groupId);
  const roomsAttempt = beginRead(roomsKey);
  return trackedRead(
    roomsKey,
    roomsAttempt,
    () =>
      rpc(
        "list_open_assignment_rooms",
        { p_group_id: groupId },
        decodeOpenAssignmentRooms,
      ).then(openListedRooms),
    (rooms) => useAppStore.getState().applyOpenAssignmentRooms(groupId, rooms),
  ).then(
    (): undefined => undefined,
    (): undefined => undefined,
  );
}

export function refreshOpenAssignmentRooms(groupId: string): Promise<void> {
  const inFlight = inFlightOpenRooms.get(groupId);
  if (inFlight) return inFlight;

  const task = (startOpenAssignmentRoomsRead(groupId) ?? Promise.resolve()).finally(
    () => {
      if (inFlightOpenRooms.get(groupId) === task) inFlightOpenRooms.delete(groupId);
    },
  );
  inFlightOpenRooms.set(groupId, task);
  return task;
}

function runHostedRoomsRead(): Promise<void> {
  const attempt = beginRead(HOSTED_ASSIGNMENT_ROOMS_READ_KEY);
  const task: Promise<void> = trackedRead(
    HOSTED_ASSIGNMENT_ROOMS_READ_KEY,
    attempt,
    () => rpc("list_hosted_assignment_rooms", {}, decodeHostedAssignmentRooms).then(openListedSummaries),
    (rooms) => useAppStore.getState().applyHostedAssignmentRooms(rooms),
  )
    .then(
      (): undefined => undefined,
      (): undefined => undefined,
    )
    .finally(() => {
      if (inFlightHostedRooms === task) inFlightHostedRooms = null;
    });
  inFlightHostedRooms = task;
  return task;
}

export function refreshHostedAssignmentRooms(): Promise<void> {
  const current = inFlightHostedRooms;
  if (current === null) return runHostedRoomsRead();
  if (pendingHostedRooms !== null) return pendingHostedRooms;

  const authGeneration = getAuthGeneration();
  const followUp = current.then(() => {
    if (pendingHostedRooms === followUp) pendingHostedRooms = null;
    if (getAuthGeneration() !== authGeneration) return;
    return runHostedRoomsRead();
  });
  pendingHostedRooms = followUp;
  return followUp;
}

function runMyOpenRoomsRead(): Promise<void> {
  const attempt = beginRead(MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY);
  // A per-group read that starts after the aggregate supersedes it for that
  // group: only groups whose per-group generation is untouched since this
  // read started may be patched by its response.
  const perGroupAtStart = new Map(readGenerations);
  const appliesToGroup = (groupId: string): boolean =>
    readGenerations.get(openAssignmentRoomsReadKey(groupId)) ===
    perGroupAtStart.get(openAssignmentRoomsReadKey(groupId));
  const task: Promise<void> = trackedRead(
    MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY,
    attempt,
    () => rpc("list_my_open_assignment_rooms", {}, decodeOpenAssignmentRooms).then(openListedRooms),
    (rooms) =>
      useAppStore.getState().applyAllOpenAssignmentRooms(rooms, appliesToGroup),
  )
    .then(
      (): undefined => undefined,
      (): undefined => undefined,
    )
    .finally(() => {
      if (inFlightMyOpenRooms === task) inFlightMyOpenRooms = null;
    });
  inFlightMyOpenRooms = task;
  return task;
}

export function refreshMyOpenAssignmentRooms(): Promise<void> {
  const current = inFlightMyOpenRooms;
  if (current === null) return runMyOpenRoomsRead();
  if (pendingMyOpenRooms !== null) return pendingMyOpenRooms;

  const authGeneration = getAuthGeneration();
  const followUp = current.then(() => {
    if (pendingMyOpenRooms === followUp) pendingMyOpenRooms = null;
    if (getAuthGeneration() !== authGeneration) return;
    return runMyOpenRoomsRead();
  });
  pendingMyOpenRooms = followUp;
  return followUp;
}

export async function loadVendorCharges(cursor?: PageCursor): Promise<void> {
  const attempt = beginRead(CHARGES_READ_KEY);
  await trackedRead(
    CHARGES_READ_KEY,
    attempt,
    () =>
      rpc(
        "get_vendor_charges",
        {
          p_before_created_at: cursor?.createdAt ?? undefined,
          p_before_id: cursor?.id ?? undefined,
          p_limit: 50,
        },
        decodeChargePage,
      ),
    (page) => useAppStore.getState().applyChargePage(page, cursor === undefined),
  );
}

export function refreshGroup(groupId: string): Promise<void> {
  const current = inFlightGroups.get(groupId);
  if (!current) return runGroupRefresh(groupId);

  const scheduled = pendingGroups.get(groupId);
  if (scheduled) return scheduled;

  const authGeneration = getAuthGeneration();
  const followUp = current.catch(() => undefined).then(() => {
    if (getAuthGeneration() !== authGeneration) return;
    return runGroupRefresh(groupId);
  });
  pendingGroups.set(groupId, followUp);
  return followUp;
}

export async function refreshExpense(expenseId: string): Promise<void> {
  const key = expenseReadKey(expenseId);
  const attempt = beginRead(key);
  await trackedRead(
    key,
    attempt,
    () =>
      rpc(
        "get_expense_context",
        { p_expense_id: expenseId },
        decodeExpenseContext,
      ),
    (context) => useAppStore.getState().applyExpenseContext(context),
  );
}

export async function loadMoreExpenses(groupId: string): Promise<void> {
  const list = useAppStore.getState().expenseLists[groupId];
  if (!list || list.complete || inFlightExpensePages.has(groupId)) {
    return;
  }
  const before = list.cursor;
  if (before === null) {
    return;
  }

  const key = expensePageReadKey(groupId);
  const attempt = beginRead(key);
  const owner = Symbol("expense_page");

  const task = (async () => {
    try {
      await trackedRead(
        key,
        attempt,
        () =>
          rpc(
            "get_group_expenses",
            {
              p_group_id: groupId,
              p_before_created_at: before.createdAt,
              p_before_id: before.id,
              p_limit: 30,
            },
            decodeExpensePage,
          ),
        (page) => useAppStore.getState().applyExpensePage(groupId, page),
      );
    } finally {
      if (inFlightExpensePageOwners.get(groupId) === owner) {
        inFlightExpensePages.delete(groupId);
        inFlightExpensePageOwners.delete(groupId);
      }
    }
  })();

  inFlightExpensePages.set(groupId, task);
  inFlightExpensePageOwners.set(groupId, owner);
  await task;
}

/**
 * Cross-group history for the bills screen. Without a cursor this reseeds the
 * list from the newest page; with one it appends the next older page.
 */
export async function loadMyExpenses(cursor?: PageCursor): Promise<void> {
  const attempt = beginRead(MY_EXPENSES_READ_KEY);
  await trackedRead(
    MY_EXPENSES_READ_KEY,
    attempt,
    () =>
      rpc(
        "get_my_expenses",
        {
          p_before_created_at: cursor?.createdAt ?? undefined,
          p_before_id: cursor?.id ?? undefined,
          p_limit: 50,
        },
        decodeExpensePage,
      ),
    (page) => useAppStore.getState().applyMyExpensePage(page, cursor === undefined),
  );
}

export function refreshSettlement(settlementId: string): Promise<void> {
  const inFlight = inFlightSettlements.get(settlementId);
  if (inFlight) return inFlight;

  const key = settlementReadKey(settlementId);
  const attempt = beginRead(key);
  let task = Promise.resolve();
  task = (async () => {
    try {
      await trackedRead(
        key,
        attempt,
        () => rpc("get_settlement", { p_settlement_id: settlementId }, decodeSettlementDetail),
        (settlement) => useAppStore.getState().applySettlementDetail(settlement),
      );
    } catch (error) {
      // A denial is a verdict about the record itself, so the cached copy
      // must not outlive it; other failures keep the cache behind a retry.
      if (
        error instanceof LedgerError &&
        (error.code === "not_a_member" || error.code === "settlement_not_found")
      ) {
        useAppStore.getState().patch((state) => {
          if (!(settlementId in state.settlementDetails)) return {};
          const settlementDetails = { ...state.settlementDetails };
          delete settlementDetails[settlementId];
          return { settlementDetails };
        });
      }
      throw error;
    } finally {
      if (inFlightSettlements.get(settlementId) === task) {
        inFlightSettlements.delete(settlementId);
      }
    }
  })();
  inFlightSettlements.set(settlementId, task);
  return task;
}

export function refreshSharedSpending(userId: string): Promise<void> {
  const inFlight = inFlightSharedSpending.get(userId);
  if (inFlight) return inFlight;

  const key = sharedSpendingReadKey(userId);
  const attempt = beginRead(key);
  let task = Promise.resolve();
  task = (async () => {
    try {
      await trackedRead(
        key,
        attempt,
        () => rpc("get_shared_spending", { p_user_id: userId }, decodeSharedSpending),
        (spending) => useAppStore.getState().applySharedSpending(userId, spending),
      );
    } finally {
      if (inFlightSharedSpending.get(userId) === task) {
        inFlightSharedSpending.delete(userId);
      }
    }
  })();
  inFlightSharedSpending.set(userId, task);
  return task;
}

export async function loadActivity(before?: number): Promise<void> {
  const attempt = beginRead(ACTIVITY_READ_KEY);
  await trackedRead(
    ACTIVITY_READ_KEY,
    attempt,
    () =>
      rpc(
        "get_activity",
        {
          p_before_id: before ?? Number.MAX_SAFE_INTEGER,
          p_limit: ACTIVITY_PAGE_SIZE,
        },
        decodeGroupEvents,
      ),
    (items) => useAppStore.getState().applyActivity({
      items,
      complete: items.length < ACTIVITY_PAGE_SIZE,
      oldestWireId: null,
    }),
  );
}

/**
 * Loads the newest page when no cursors are given, or the page strictly older
 * than each stream's cursor. Each stream is paged independently: exhausting
 * one says nothing about the other.
 */
export async function loadConversation(
  groupId: string,
  cursors?: ConversationPageCursors,
): Promise<Conversation | null> {
  const key = conversationReadKey(groupId);
  const attempt = beginRead(key);
  return await trackedRead(
    key,
    attempt,
    () =>
      rpc(
        "get_conversation_v2",
        {
          p_group_id: groupId,
          p_message_before_created_at: cursors?.messageBefore?.createdAt ?? undefined,
          p_message_before_id: cursors?.messageBefore?.id ?? undefined,
          p_event_before_created_at: cursors?.eventBefore?.createdAt ?? undefined,
          p_event_before_id:
            cursors?.eventBefore === undefined || cursors.eventBefore === null
              ? undefined
              : Number(cursors.eventBefore.id),
          p_limit: 50,
        },
        decodeConversation,
      ),
    (data) => {
      useAppStore
        .getState()
        .applyConversation(groupId, {
          kind: cursors === undefined ? "head" : "older",
          envelope: data,
        });
      const summaries: AssignmentRoomSummary[] = [];
      const access: AssignmentRoomAccessEntry[] = [];
      for (const event of data.events) {
        if (event.assignmentRoom === undefined || event.assignmentRoom === null) continue;
        if ("summaryCt" in event.assignmentRoom) continue;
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
    },
  );
}

const inFlightGroups = new Map<string, Promise<void>>();
const pendingGroups = new Map<string, Promise<void>>();
const inFlightExpensePages = new Map<string, Promise<void>>();
const inFlightExpensePageOwners = new Map<string, symbol>();
const inFlightSettlements = new Map<string, Promise<void>>();
const inFlightSharedSpending = new Map<string, Promise<void>>();

interface ReadAttempt {
  generation: number;
  authGeneration: number;
}

const readGenerations = new Map<string, ReadAttempt>();
const ACTIVITY_READ_KEY = "activity";

function setReadState(key: string, read: ResourceReadState): void {
  if (key === ACTIVITY_READ_KEY) {
    useAppStore.getState().setActivityRead(read);
    return;
  }
  useAppStore.getState().setResourceRead(key, read);

}

function beginRead(key: string): ReadAttempt {
  const previous = readGenerations.get(key);
  const attempt: ReadAttempt = {
    generation: (previous?.generation ?? 0) + 1,
    authGeneration: getAuthGeneration(),
  };
  readGenerations.set(key, attempt);
  setReadState(key, { status: "loading" });
  return attempt;
}

function isCurrentRead(key: string, attempt: ReadAttempt): boolean {
  const current = readGenerations.get(key);
  return (
    current?.generation === attempt.generation &&
    current.authGeneration === attempt.authGeneration &&
    getAuthGeneration() === attempt.authGeneration
  );
}

async function trackedRead<T>(
  key: string,
  attempt: ReadAttempt,
  read: () => Promise<T>,
  publish: (value: T) => void,
): Promise<T | null> {
  let value: T;
  try {
    value = await read();
  } catch (error) {
    if (!isCurrentRead(key, attempt)) return null;
    setReadState(key, {
      status: "error",
      code: error instanceof LedgerError ? error.code : "unknown",
    });
    throw error;
  }

  if (!isCurrentRead(key, attempt)) return null;
  publish(value);
  setReadState(key, { status: "ready" });
  return value;
}

function refreshStaleDetails(
  groupId: string,
  snapshot: GroupSnapshot,
  prevLedgerVersion: number | null,
): void {
  const versionChanged =
    prevLedgerVersion === null ||
    prevLedgerVersion !== snapshot.group.ledgerVersion;

  const summariesById = new Map<string, ExpenseSummary>();
  for (const exp of snapshot.recentExpenses) {
    summariesById.set(exp.id, exp);
  }

  const details = useAppStore.getState().expenseDetails;
  for (const detail of Object.values(details)) {
    if (detail.expense.groupId !== groupId) continue;

    const summary = summariesById.get(detail.expense.id);
    if (summary) {
      if (
        detail.expense.currentVersionNo !== summary.versionNo ||
        detail.expense.status !== summary.status
      ) {
        void refreshExpense(detail.expense.id);
      }
    } else if (versionChanged) {
      void refreshExpense(detail.expense.id);
    }
  }
}

function refreshStaleSettlementDetails(
  groupId: string,
  snapshot: GroupSnapshot,
  prevLedgerVersion: number | null,
): void {
  if (prevLedgerVersion !== null && prevLedgerVersion === snapshot.group.ledgerVersion) {
    return;
  }

  // The snapshot only carries its bounded recent-confirmed list, so a detail
  // it omits may simply be older or voided: a matching status is the only
  // cheap proof the cached copy is still fresh.
  const snapshotStatuses = new Map(
    snapshot.settlements.map((s) => [s.id, s.status] as const),
  );
  const details = useAppStore.getState().settlementDetails;
  for (const [id, settlement] of Object.entries(details)) {
    if (settlement.groupId !== groupId) continue;
    if (snapshotStatuses.get(id) === settlement.status) continue;
    void refreshSettlement(id);
  }
}


async function executeRefreshGroup(groupId: string): Promise<void> {
  const state = useAppStore.getState();
  const prev = state.groups[groupId];
  const prevVersion = prev?.group.ledgerVersion ?? null;
  const prevEventId = prev?.lastEventId ?? null;

  const key = groupReadKey(groupId);
  const attempt = beginRead(key);

  const overviewRead = trackedRead(
    key,
    attempt,
    () => rpc("get_group_overview_v2", { p_group_id: groupId }, decodeGroupOverviewV2),
    (value) => useAppStore.getState().applyGroup(value),
  );
  const roomsRead = startOpenAssignmentRoomsRead(groupId);

  const snapshot = await overviewRead;
  await roomsRead;

  if (snapshot === null || !isCurrentRead(key, attempt)) return;
  refreshStaleDetails(groupId, snapshot, prevVersion);
  refreshStaleSettlementDetails(groupId, snapshot, prevVersion);
  const conversation = useAppStore.getState().conversations[groupId];
  const loaded = conversation !== undefined && conversation.messages.length > 0;
  if (loaded && prevEventId !== null && snapshot.lastEventId > prevEventId) {
    void loadConversation(groupId);
  }
}

function runGroupRefresh(groupId: string): Promise<void> {
  const task = executeRefreshGroup(groupId).finally(() => {
    if (inFlightGroups.get(groupId) !== task) return;
    inFlightGroups.delete(groupId);
    const followUp = pendingGroups.get(groupId);
    if (followUp) {
      pendingGroups.delete(groupId);
      inFlightGroups.set(groupId, followUp);
    }
  });
  inFlightGroups.set(groupId, task);
  return task;
}

const ACTIVITY_PAGE_SIZE = 50;

export interface ConversationPageCursors {
  messageBefore: PageCursor | null;
  eventBefore: PageCursor | null;
}
