import {
  decodeConversation,
  decodeExpensePage,
  decodeGroupEvents,
  decodeChargePage,
} from "@/lib/ledger/decode";
import {
  decodeExpenseContext,
  decodeHostedAssignmentRooms,
  decodeOpenAssignmentRooms,
} from "@/lib/ledger/decode-assignment-room";
import { decodeSettlementDetail } from "@/lib/ledger/decode-settlement-detail";
import { decodeGroupOverviewV2 } from "@/lib/ledger/decode-group-overview";
import { arrayOf, decodeSharedSpending, decodeUserProfile } from "@/lib/ledger/decode-expense";
import {
  CHARGES_READ_KEY,
  conversationReadKey,
  expensePageReadKey,
  expenseReadKey,
  HOSTED_ASSIGNMENT_ROOMS_READ_KEY,
  MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY,
  MY_EXPENSES_READ_KEY,
  groupReadKey,
  openAssignmentRoomsReadKey,
  settlementReadKey,
  sharedSpendingReadKey,
  useAppStore,
} from "@/stores/app-store";
import type { Conversation, ExpenseSummary, GroupSnapshot, PageCursor, UserProfile } from "@/types/ledger";
import { getAuthGeneration, rpc } from "./client";
import {
  ACTIVITY_READ_KEY,
  beginRead,
  coalescedRead,
  currentReadAttempt,
  invalidateReadAttempts,
  isCurrentRead,
  readAttemptsNow,
  trackedRead,
} from "./read-attempt";
import { conversationArgs, evictDeniedSettlement, publishConversation, type ConversationPageCursors } from "./read-publish";
import { refreshLedgerProjection } from "./encrypted-ledger-refresh";

export function readUserBlocks(): Promise<UserProfile[]> {
  return rpc("get_user_blocks", {}, (raw) => arrayOf(raw, [], decodeUserProfile));
}

const inFlightExpensePages = new Map<string, Promise<void>>();
const inFlightExpensePageOwners = new Map<string, symbol>();
const inFlightSettlements = new Map<string, Promise<void>>();
const inFlightSharedSpending = new Map<string, Promise<void>>();
const inFlightOpenRooms = new Map<string, Promise<void>>();
let inFlightHostedRooms: Promise<void> | null = null;
let pendingHostedRooms: Promise<void> | null = null;
let inFlightMyOpenRooms: Promise<void> | null = null;
let pendingMyOpenRooms: Promise<void> | null = null;

export function invalidateSyncReads(): void {
  invalidateReadAttempts();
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
        void refreshPlaintextExpense(detail.expense.id);
      }
    } else if (versionChanged) {
      void refreshPlaintextExpense(detail.expense.id);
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
    void refreshPlaintextSettlement(id);
  }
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
      ),
    (rooms) => useAppStore.getState().applyOpenAssignmentRooms(groupId, rooms),
  ).then(
    (): undefined => undefined,
    (): undefined => undefined,
  );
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
    void loadPlaintextConversation(groupId);
  }
}

export function refreshPlaintextGroup(groupId: string): Promise<void> {
  return coalescedRead(groupReadKey(groupId), () => executeRefreshGroup(groupId));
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
    () => rpc("list_hosted_assignment_rooms", {}, decodeHostedAssignmentRooms),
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
  const perGroupAtStart = readAttemptsNow();
  const appliesToGroup = (groupId: string): boolean =>
    currentReadAttempt(openAssignmentRoomsReadKey(groupId)) ===
    perGroupAtStart.get(openAssignmentRoomsReadKey(groupId));
  const task: Promise<void> = trackedRead(
    MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY,
    attempt,
    () => rpc("list_my_open_assignment_rooms", {}, decodeOpenAssignmentRooms),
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

export async function refreshPlaintextExpense(expenseId: string): Promise<void> {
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

export function refreshPlaintextSettlement(settlementId: string): Promise<void> {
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
      evictDeniedSettlement(settlementId, error);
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

export function refreshPlaintextSharedSpending(userId: string): Promise<void> {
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

export async function loadMorePlaintextExpenses(groupId: string): Promise<void> {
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
export async function loadMyPlaintextExpenses(cursor?: PageCursor): Promise<void> {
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

const ACTIVITY_PAGE_SIZE = 50;

export async function loadPlaintextActivity(before?: number): Promise<void> {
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
    (items) =>
      useAppStore.getState().applyActivity({
        items,
        complete: items.length < ACTIVITY_PAGE_SIZE,
        oldestWireId: items.at(-1)?.id ?? null,
      }),
  );
}

/**
 * Loads the newest page when no cursors are given, or the page strictly older
 * than each stream's cursor. Each stream is paged independently: exhausting
 * one says nothing about the other.
 */
export async function loadPlaintextConversation(
  groupId: string,
  cursors?: ConversationPageCursors,
): Promise<Conversation | null> {
  const key = conversationReadKey(groupId);
  const attempt = beginRead(key);
  return await trackedRead(
    key,
    attempt,
    () => rpc("get_conversation_v2", conversationArgs(groupId, cursors), decodeConversation),
    (conversation) => publishConversation({ groupId, cursors, conversation }),
  );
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
  void refreshOpenAssignmentRooms(groupId).catch(() => undefined);
  return refreshLedgerProjection(groupId);
}

export {
  refreshLedgerExpense as refreshExpense,
  refreshLedgerSettlement as refreshSettlement,
  refreshLedgerSharedSpending as refreshSharedSpending,
  loadMoreLedgerExpenses as loadMoreExpenses,
  loadMyLedgerExpenses as loadMyExpenses,
  loadLedgerActivity as loadActivity,
  loadLedgerConversation as loadConversation,
} from "./encrypted-ledger-refresh";
