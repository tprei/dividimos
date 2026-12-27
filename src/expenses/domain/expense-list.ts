import { ownPart } from "@/expenses/domain/expense-attribution";
import type {
  ExpenseReadHealth,
  ExpenseSummary,
  ExpensePage,
  ExpenseDetail,
} from "@/ledger/domain/expense-record";
import type { PageCursor } from "@/shared/kernel/page";

export interface ExpenseListState {
  ids: string[];
  /** Strict boundary for the next older page; null when there is none. */
  cursor: PageCursor | null;
  complete: boolean;
  /** Count over the whole scope; null until a page reported it, or while a group in it has not opened. */
  total: number | null;
}

const emptyList: ExpenseListState = { ids: [], cursor: null, complete: false, total: null };

/** A chain verdict from an opened history holds until another version is recorded. */
export function mergeExpenseHealth(
  current: Record<string, ExpenseReadHealth>,
  incoming: Record<string, ExpenseReadHealth>,
): Record<string, ExpenseReadHealth> {
  const next = { ...current };
  for (const [expenseId, health] of Object.entries(incoming)) {
    const previous = current[expenseId];
    if (previous !== undefined && health.lastRecordedVersionNo < previous.lastRecordedVersionNo) continue;
    next[expenseId] =
      health.chainValid === null && previous?.lastRecordedVersionNo === health.lastRecordedVersionNo
        ? { ...health, chainValid: previous.chainValid }
        : health;
  }
  return next;
}

export function upsertSummaries(
  expenses: Record<string, ExpenseSummary>,
  summaries: ExpenseSummary[],
): Record<string, ExpenseSummary> {
  if (summaries.length === 0) return expenses;
  const next = { ...expenses };
  for (const summary of summaries) next[summary.id] = summary;
  return next;
}

/** Whether a bill's row was read before `row`: an older version, or the same one before the viewer claimed a guest in it. */
export function isRowBehind(shown: ExpenseSummary | undefined, row: ExpenseSummary): boolean {
  if (shown === undefined) return false;
  if (shown.versionNo !== row.versionNo) return shown.versionNo < row.versionNo;
  return shown.myShareCents < row.myShareCents || shown.myPaidCents < row.myPaidCents;
}

function cursorFor(rows: readonly ExpenseSummary[]): PageCursor | null {
  const last = rows[rows.length - 1];
  return last === undefined ? null : { createdAt: last.createdAt, id: last.id };
}

/**
 * Puts a read's newest bills on top of the group's list. The list has no holes,
 * so when it does not reach the oldest of them it starts over from the read,
 * and older pages load again with an unknown total.
 */
export function listFromSeed(
  existing: ExpenseListState | undefined,
  seed: ExpenseSummary[],
): ExpenseListState {
  const headIds = seed.map((row) => row.id);
  const oldest = headIds.at(-1);
  if (existing === undefined || oldest === undefined || !existing.ids.includes(oldest)) {
    return { ids: headIds, cursor: cursorFor(seed), complete: seed.length < 20, total: null };
  }
  const head = new Set(headIds);
  return { ...existing, ids: [...headIds, ...existing.ids.filter((id) => !head.has(id))] };
}

export function appendPage(
  existing: ExpenseListState | undefined,
  page: ExpensePage,
): ExpenseListState {
  const prev = existing ?? emptyList;
  const known = new Set(prev.ids);
  const fresh = page.expenses.filter((row) => !known.has(row.id)).map((row) => row.id);
  return {
    ids: [...prev.ids, ...fresh],
    // The server's own cursor and completeness, never inferred from the page.
    cursor: page.nextCursor,
    complete: page.complete,
    total: page.total,
  };
}

/** Puts a reload in place of the bills it covers and keeps the older pages that landed below them. */
export function reloadedList(existing: ExpenseListState, page: ExpensePage): ExpenseListState {
  const reloaded = appendPage(undefined, page);
  const oldest = reloaded.ids.at(-1);
  const end = page.complete || oldest === undefined ? -1 : existing.ids.indexOf(oldest);
  const older = end === -1 ? [] : existing.ids.slice(end + 1);
  if (older.length === 0) return reloaded;
  return { ...reloaded, ids: [...reloaded.ids, ...older], cursor: existing.cursor, complete: existing.complete };
}

export function summaryFromDetail(detail: ExpenseDetail, meId: string | null): ExpenseSummary {
  const { expense, current, participants } = detail;
  // The server's expense summaries come from the active-only participant
  // view, so a deleted bill reports a zero share there; a detail fetched
  // after the participants fix would otherwise disagree and flip chat cards.
  const mine = meId === null || expense.status === "deleted" ? undefined : ownPart(participants, meId);
  return {
    id: expense.id,
    groupId: expense.groupId,
    creatorId: expense.creatorId,
    status: expense.status,
    occurredOn: expense.occurredOn,
    createdAt: expense.createdAt,
    versionNo: expense.currentVersionNo,
    title: current.title,
    merchantName: current.merchantName,
    expenseType: current.expenseType,
    totalCents: current.totalCents,
    myShareCents: mine?.shareCents ?? 0,
    myPaidCents: mine?.paidCents ?? 0,
    participantCount: participants.length,
  };
}
