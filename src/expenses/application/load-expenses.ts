import type { ExpenseContext, ExpensePage, ExpenseReadHealth, ExpenseSummary } from "@/ledger/domain/expense-record";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import {
  byCreatedAtDescIdDesc,
  expenseDetailOf,
  expenseHealthOf,
  expenseSummariesOf,
} from "@/ledger/domain/ledger-views";
import { partOf } from "@/ledger/domain/group-balances";
import type { ExpenseContent } from "@/ledger/domain/facts";
import { isRowBehind, upsertSummaries } from "@/expenses/domain/expense-list";
import { useAppStore } from "@/store/app-store";
import {
  expensePageReadKey,
  expenseReadKey,
  MY_EXPENSES_READ_KEY,
  OLDER_MY_EXPENSES_READ_KEY,
} from "@/store/read-keys";
import type { PageCursor } from "@/shared/kernel/page";
import { rpc } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { openGroupMetadata } from "@/groups/application/open-group-metadata";
import { ledgerProfiles } from "@/groups/domain/group-view";
import { loadExpenseHistory, type ExpenseHistory, type ExpenseVersionRef } from "@/ledger/application/load-ledger";
import { completeLedger, contentsFor, currentViewerId, heldLedger } from "@/ledger/application/ready-ledger";
import { acceptedGroupIds } from "@/groups/application/accepted-groups";
import { selectLedgerPositions } from "@/groups/application/money-read";
import type { PublishedGroupRead } from "@/groups/application/group-read-connections";
import { decodeLedgerExpenseContext } from "@/ledger/infrastructure/ledger-wire";
import { openChatMetadata } from "@/groups/application/open-messages";
import { beginRead, coalescedRead, trackedRead } from "@/store/read-status";
import { readSealedGroupMetadata } from "@/groups/infrastructure/group-rpc";

const GROUP_PAGE_SIZE = 30;
const PERSONAL_PAGE_SIZE = 50;

async function readLedgerExpense(expenseId: string): Promise<{ context: ExpenseContext; health: ExpenseReadHealth }> {
  const readIn = (groupId: string) =>
    Promise.all([
      readSealedGroupMetadata(groupId)
        .then(openChatMetadata)
        .then((chat) => openGroupMetadata(groupId, chat))
        .then(({ meta }) => meta),
      completeLedger(groupId),
      loadExpenseHistory(expenseId),
    ]);
  const located = rpc("get_ledger_expense_context", { p_expense_id: expenseId }, decodeLedgerExpenseContext);
  // A listed bill is read beside its locator instead of after it. The locator still decides, because a save the
  // server refused leaves the bill listed for a moment in a group that does not have it.
  const listedIn = useAppStore.getState().expenses[expenseId]?.groupId;
  const early = listedIn === undefined ? null : readIn(listedIn);
  void early?.catch(() => undefined);
  const locator = await located;
  const [meta, state, opened] = await (listedIn === locator.groupId && early !== null
    ? early
    : readIn(locator.groupId));
  const folded = new Set(
    state.expenses
      .get(expenseId)
      ?.versions.flatMap(({ valid, seq, versionNo }) => (valid ? [`${seq}:${versionNo}`] : [])),
  );
  const unattested = (candidate: ExpenseHistory): string[] => {
    const attested = new Set(candidate.versions.map(({ seq, versionNo }) => `${seq}:${versionNo}`));
    return [...folded].filter((key) => !attested.has(key));
  };
  // Only a verified row must carry money; an unverified one is left out of the projection.
  const withoutMoney = (candidate: ExpenseHistory): boolean =>
    candidate.versions.some(
      ({ seq, versionNo, money, signatureValid }) =>
        signatureValid && money === null && folded.has(`${seq}:${versionNo}`),
    );
  let history = opened;
  if (withoutMoney(history))
    throw new RequestError("invalid_wire", { cause: "A folded version arrives without money" });
  if (unattested(history).length > 0) {
    history = await loadExpenseHistory(expenseId);
    if (withoutMoney(history) || unattested(history).length > 0) {
      throw new RequestError("invalid_wire", {
        cause: "The history read does not attest the versions the fold records",
      });
    }
  }
  const versions = new Map(
    history.versions.flatMap(({ seq, versionNo, authorId, createdAt, money }) =>
      money !== null && folded.has(`${seq}:${versionNo}`)
        ? [[versionNo, { expenseId, versionNo, authorId, createdAt, money }] as const]
        : [],
    ),
  );
  const contents = new Map([[expenseId, history.contents]]);
  const health = expenseHealthOf({ state, contents, expenseId, chainValid: history.chainValid });
  if (health === null) throw new RequestError("expense_not_found");
  const detail = expenseDetailOf({
    state,
    contents,
    expenseId,
    meta: {
      group: { id: meta.group.id, name: meta.group.name, kind: meta.group.kind },
      profiles: ledgerProfiles(meta),
      guestClaimLinkGenerations: new Map(locator.claimLinks.map(({ guestId, generation }) => [guestId, generation])),
      versions: new Map([[expenseId, versions]]),
    },
  });
  if (detail === null)
    throw new RequestError("invalid_wire", { cause: "The shown version's content failed its attestation" });
  return { context: { detail, assignmentRoom: locator.assignmentRoom }, health };
}

/** Locates the expense, then projects its detail from the group's fold and the verified history. */
export function loadExpense(expenseId: string): Promise<void> {
  const key = expenseReadKey(expenseId);
  return coalescedRead(key, async () => {
    const attempt = beginRead(key);
    try {
      await trackedRead(
        key,
        attempt,
        () => readLedgerExpense(expenseId),
        ({ context, health }) => {
          useAppStore.getState().applyExpenseContext(context);
          useAppStore.getState().applyExpenseHealth({ [expenseId]: health });
        },
      );
    } catch (error) {
      if (attempt.session.isCurrent()) evictDeniedExpense(expenseId, error);
      throw error;
    }
  });
}

/** Reads each open expense and each older row again when a published fold no longer matches it. */
export function loadStaleExpenses({ groupId, state, previousHealth }: PublishedGroupRead): void {
  void renewOlderRows(groupId, state).catch(() => undefined);
  for (const [id, detail] of Object.entries(useAppStore.getState().expenseDetails)) {
    if (detail.expense.groupId !== groupId) continue;
    const entry = state.expenses.get(id);
    if (
      entry === undefined ||
      entry.current?.versionNo !== detail.expense.currentVersionNo ||
      entry.current?.lifecycle !== detail.expense.status ||
      previousHealth[id]?.lastRecordedVersionNo !== entry.lastVersionNo ||
      detail.participants.some(
        ({ guest }) => guest !== null && guest.claimedBy !== (state.guestClaims.get(guest.id) ?? null),
      )
    ) {
      void loadExpense(id).catch(() => undefined);
    }
  }
}

type ExpensePageRead = {
  page: ExpensePage;
  health: Record<string, ExpenseReadHealth>;
  states: ReadonlyMap<string, GroupLedgerState>;
};

/** The page after the cursor with its content opened, one request per group, and the total its rows add up to. */
async function expensePage(input: {
  rows: readonly ExpenseSummary[];
  total: number | null;
  states: ReadonlyMap<string, GroupLedgerState>;
  viewerId: string;
  cursor: PageCursor | undefined;
  size: number;
}): Promise<ExpensePageRead> {
  const { cursor, size, viewerId } = input;
  const after =
    cursor === undefined
      ? input.rows
      : input.rows.filter(
          ({ createdAt, id }) => createdAt < cursor.createdAt || (createdAt === cursor.createdAt && id < cursor.id),
        );
  const chosen = after.slice(0, size);
  const chosenIds = new Set(chosen.map(({ id }) => id));
  const refsByGroup = new Map<string, ExpenseVersionRef[]>();
  for (const { groupId, id, versionNo } of chosen) {
    refsByGroup.set(groupId, [...(refsByGroup.get(groupId) ?? []), { expenseId: id, versionNo }]);
  }
  const contents = new Map<string, Map<number, ExpenseContent>>();
  for (const scoped of await Promise.all([...refsByGroup].map(([groupId, refs]) => contentsFor(groupId, refs)))) {
    for (const [expenseId, versions] of scoped) contents.set(expenseId, versions);
  }
  const expenses: ExpenseSummary[] = [];
  const health: Record<string, ExpenseReadHealth> = {};
  for (const groupId of refsByGroup.keys()) {
    const state = input.states.get(groupId);
    if (state === undefined) continue;
    for (const row of expenseSummariesOf({ state, contents, viewerId })) {
      if (!chosenIds.has(row.id)) continue;
      expenses.push(row);
      const value = expenseHealthOf({ state, contents, expenseId: row.id, chainValid: null });
      if (value !== null) health[row.id] = value;
    }
  }
  const last = chosen.at(-1);
  return {
    page: {
      expenses: expenses.sort(byCreatedAtDescIdDesc),
      nextCursor: after.length > size && last !== undefined ? { createdAt: last.createdAt, id: last.id } : null,
      complete: after.length <= size,
      total: input.total,
    },
    health,
    states: input.states,
  };
}

/** A published fold brings only the group's newest rows, so the older ones this device holds are renewed here. */
async function renewOlderRows(groupId: string, state: GroupLedgerState): Promise<void> {
  const session = currentSession();
  const viewerId = await currentViewerId();
  const { expenses } = useAppStore.getState();
  const rows = expenseSummariesOf({ state, contents: new Map(), viewerId }).filter((row) =>
    isRowBehind(expenses[row.id], row),
  );
  if (rows.length === 0) return;
  const states = new Map([[groupId, state]]);
  const { page } = await expensePage({ rows, total: null, states, viewerId, cursor: undefined, size: rows.length });
  if (!session.isCurrent()) return;
  useAppStore.getState().patch((store) => ({
    expenses: upsertSummaries(
      store.expenses,
      page.expenses.filter((row) => isRowBehind(store.expenses[row.id], row)),
    ),
  }));
}

/**
 * Loads the group's next page below its list cursor; a page already loading is not asked again, and
 * one the list no longer ends at is left out. Rows the group moved past while the page loaded are renewed.
 */
export async function loadMoreExpenses(groupId: string): Promise<void> {
  const key = expensePageReadKey(groupId);
  const { expenseLists, reads } = useAppStore.getState();
  const list = expenseLists[groupId];
  if (list === undefined || list.complete || list.cursor === null || reads[key]?.status === "loading") return;
  const cursor = list.cursor;
  const attempt = beginRead(key);
  await trackedRead(
    key,
    attempt,
    async () => {
      const viewerId = await currentViewerId();
      const state = await heldLedger(groupId);
      const rows = expenseSummariesOf({ state, contents: new Map(), viewerId });
      const states = new Map([[groupId, state]]);
      return expensePage({ rows, total: rows.length, states, viewerId, cursor, size: GROUP_PAGE_SIZE });
    },
    ({ page, health, states }) => {
      const { expenseLists: lists, ledgerRead } = useAppStore.getState();
      const end = lists[groupId]?.cursor;
      if (end?.id !== cursor.id || end.createdAt !== cursor.createdAt) return;
      useAppStore.getState().applyExpensePage(groupId, page);
      useAppStore.getState().applyExpenseHealth(health);
      const shown = ledgerRead[groupId];
      if (shown?.kind !== "ready" || shown.lastSeq <= (states.get(groupId)?.lastSeq ?? 0)) return;
      void heldLedger(groupId)
        .then((state) => renewOlderRows(groupId, state))
        .catch(() => undefined);
    },
  );
}

function involves(input: { state: GroupLedgerState; row: ExpenseSummary; viewerId: string }): boolean {
  const { state, row, viewerId } = input;
  if (row.creatorId === viewerId) return true;
  const money = state.expenses.get(row.id)?.current?.money;
  return money !== undefined && partOf(state, money, viewerId) !== null;
}

function listsBillsOf(groupId: string): boolean {
  const { expenses, myExpenses } = useAppStore.getState();
  return myExpenses.ids.some((id) => expenses[id]?.groupId === groupId);
}

/** Null for a group whose keys have not reached this device. One with bills on screen fails the read instead, so they stay. */
async function openedLedger(groupId: string): Promise<GroupLedgerState | null> {
  try {
    return await heldLedger(groupId);
  } catch (error) {
    if (!(error instanceof RequestError) || error.code !== "group_locked" || listsBillsOf(groupId)) throw error;
    return null;
  }
}

/**
 * Rows the viewer created or takes part in, active or deleted, across every accepted group that opened, from the
 * folds the group screens show, so listing them does not ask the server for every group.
 * While one has not opened the total is unknown, and with no rows to list the read fails as locked.
 */
async function readMyRows() {
  const viewerId = await currentViewerId();
  const groupIds = acceptedGroupIds(viewerId);
  const states = new Map<string, GroupLedgerState>();
  await Promise.all(
    groupIds.map(async (groupId) => {
      const state = await openedLedger(groupId);
      if (state !== null) states.set(groupId, state);
    }),
  );
  const rows = [...states.values()]
    .flatMap((state) =>
      expenseSummariesOf({ state, contents: new Map(), viewerId }).filter((row) => involves({ state, row, viewerId })),
    )
    .sort(byCreatedAtDescIdDesc);
  const lockedGroupIds = groupIds.filter((groupId) => !states.has(groupId));
  if (lockedGroupIds.length > 0 && rows.length === 0) throw new RequestError("group_locked");
  return { rows, total: lockedGroupIds.length === 0 ? rows.length : null, states, viewerId, lockedGroupIds };
}

/** Keeps the newer version of a bill on screen while its group shows more than this read does. */
function asShown(page: ExpensePage, states: ReadonlyMap<string, GroupLedgerState>): ExpensePage {
  const { expenses, ledgerRead } = useAppStore.getState();
  return {
    ...page,
    expenses: page.expenses.map((row) => {
      const shown = expenses[row.id];
      const group = ledgerRead[row.groupId];
      const readSeq = states.get(row.groupId)?.lastSeq ?? 0;
      const groupIsAhead = group?.kind === "ready" && (group.pending === true || group.lastSeq > readSeq);
      return groupIsAhead && shown !== undefined && shown.versionNo > row.versionNo ? shown : row;
    }),
  };
}

/** Reads down to the last bill the list shows, so a reload does not take loaded pages away. */
async function readNewestMyExpenses(): Promise<void> {
  const attempt = beginRead(MY_EXPENSES_READ_KEY);
  await trackedRead(
    MY_EXPENSES_READ_KEY,
    attempt,
    async () => {
      const mine = await readMyRows();
      const shown = new Set(useAppStore.getState().myExpenses.ids);
      const reach = mine.rows.findLastIndex(({ id }) => shown.has(id)) + 1;
      return expensePage({ ...mine, cursor: undefined, size: Math.max(PERSONAL_PAGE_SIZE, reach) });
    },
    ({ page, health, states }) => {
      useAppStore.getState().applyMyExpensePage(asShown(page, states), true);
      useAppStore.getState().applyExpenseHealth(health);
    },
  );
}

/** The page after the cursor; one the list no longer ends at, or that misses a group opened meanwhile, is left out. */
async function readOlderMyExpenses(cursor: PageCursor): Promise<void> {
  const before = useAppStore.getState();
  const attempt = beginRead(OLDER_MY_EXPENSES_READ_KEY);
  await trackedRead(
    OLDER_MY_EXPENSES_READ_KEY,
    attempt,
    async () => {
      const { lockedGroupIds, ...mine } = await readMyRows();
      const read = await expensePage({ ...mine, cursor, size: PERSONAL_PAGE_SIZE });
      return { ...read, lockedGroupIds };
    },
    ({ page, health, states, lockedGroupIds }) => {
      const now = useAppStore.getState();
      const end = now.myExpenses.cursor;
      if (end?.id !== cursor.id || end.createdAt !== cursor.createdAt) return;
      if (selectLedgerPositions(now, lockedGroupIds) !== selectLedgerPositions(before, lockedGroupIds)) return;
      useAppStore.getState().applyMyExpensePage(asShown(page, states), false);
      useAppStore.getState().applyExpenseHealth(health);
    },
  );
}

/** Reads the viewer's newest bills, one read at a time, or the page after the cursor the list ends at. */
export function loadMyExpenses(cursor?: PageCursor): Promise<void> {
  if (cursor !== undefined) return readOlderMyExpenses(cursor);
  return coalescedRead(MY_EXPENSES_READ_KEY, readNewestMyExpenses);
}

export function evictDeniedExpense(expenseId: string, error: unknown): void {
  if (!(error instanceof RequestError)) return;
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
