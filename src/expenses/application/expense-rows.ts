import type { GroupSnapshot } from "@/groups/domain/group";
import { groupNameOf } from "@/groups/application/group-lists";
import type { ExpenseDetail, ExpenseSummary } from "@/ledger/domain/expense-record";
import type { AppState } from "@/store/app-store";
import type { ExpenseListState } from "../domain/expense-list";
import { selectGroupDisplayedArchived } from "@/groups/application/money-read";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { Me } from "@/people/domain/person";

/**
 * List reads move health without the detail, so a detail is trusted only when health names the same
 * recorded version.
 */
export function selectRecordedExpenseDetail(
  state: Pick<AppState, "expenseDetails" | "expenseHealth">,
  expenseId: string,
): ExpenseDetail | null {
  const detail = state.expenseDetails[expenseId];
  const health = state.expenseHealth[expenseId];
  return detail && health && health.lastRecordedVersionNo === detail.expense.lastRecordedVersionNo
    ? detail
    : null;
}

export function selectExpenseList(state: AppState, groupId: string) {
  const list = state.expenseLists[groupId];
  const summaries = [];
  if (list) {
    for (const id of list.ids) {
      const summary = state.expenses[id];
      if (summary) summaries.push(summary);
    }
  }
  return summaries;
}

/**
 * One history row of the bills screen, named the way the home screen names
 * groups: a DM is labelled with the counterparty, never with its internal name.
 */
export interface MyExpenseRow {
  id: string;
  groupId: string;
  title: string;
  merchantName: string | null;
  occurredOn: string;
  totalCents: number;
  deleted: boolean;
  groupName: string;
}

interface MyExpenseRowEntry {
  summary: ExpenseSummary;
  snapshot: GroupSnapshot | undefined;
  row: MyExpenseRow;
}

interface MyExpenseRowsCache {
  list: ExpenseListState;
  meId: string | null;
  entries: Map<string, MyExpenseRowEntry>;
  rows: MyExpenseRow[];
}

let myExpenseRowsCache: MyExpenseRowsCache | null = null;

/**
 * Rows for the bills screen in list order. Cached per row: a store
 * write that touches no listed expense and none of their groups — another
 * group's refresh, an activity merge, a read transition — keeps the previous
 * array identity so the screen does not re-render.
 */
export function selectMyExpenseRows(state: AppState): MyExpenseRow[] {
  const meId = state.me?.id ?? null;
  const cache = myExpenseRowsCache;
  if (cache !== null && cache.list === state.myExpenses && cache.meId === meId) {
    let unchanged = true;
    for (const entry of cache.entries.values()) {
      if (
        state.expenses[entry.summary.id] !== entry.summary ||
        state.groups[entry.summary.groupId] !== entry.snapshot
      ) {
        unchanged = false;
        break;
      }
    }
    if (unchanged) return cache.rows;
  }
  const entries = new Map<string, MyExpenseRowEntry>();
  const rows: MyExpenseRow[] = [];
  if (meId !== null) {
    for (const id of state.myExpenses.ids) {
      const summary = state.expenses[id];
      if (summary === undefined) continue;
      const snapshot = state.groups[summary.groupId];
      const reusable =
        cache !== null && cache.meId === meId ? cache.entries.get(id) : undefined;
      const entry =
        reusable && reusable.summary === summary && reusable.snapshot === snapshot
          ? reusable
          : {
              summary,
              snapshot,
              row: {
                id: summary.id,
                groupId: summary.groupId,
                title: summary.title,
                merchantName: summary.merchantName,
                occurredOn: summary.occurredOn,
                totalCents: summary.totalCents,
                deleted: summary.status === "deleted",
                groupName: groupNameOf(snapshot, meId),
              },
            };
      entries.set(id, entry);
      rows.push(entry.row);
    }
  }
  const stable =
    cache !== null &&
    cache.meId === meId &&
    cache.rows.length === rows.length &&
    cache.rows.every((row, index) => row === rows[index]);
  myExpenseRowsCache = { list: state.myExpenses, meId, entries, rows: stable ? cache.rows : rows };
  return myExpenseRowsCache.rows;
}

interface RecentExpensesCache {
  list: ExpenseListState;
  expenses: Record<string, ExpenseSummary>;
  groups: Record<string, GroupSnapshot>;
  ledgerRead: Record<string, LedgerReadStatus>;
  me: Me | null;
  bills: RecentExpenseItem[];
}

export interface RecentExpenseItem {
  id: string;
  title: string;
  totalCents: number;
  occurredOn: string;
  groupName: string;
  myShareCents: number;
  myPaidCents: number;
}

export function selectRecentExpenses(
  state: AppState,
  limit = 3,
): RecentExpenseItem[] {
  const me = state.me;
  if (!me) return [];
  const result: RecentExpenseItem[] = [];
  for (const id of state.myExpenses.ids) {
    if (result.length >= limit) break;
    const exp = state.expenses[id];
    if (!exp || exp.status === "deleted") continue;
    const snapshot = state.groups[exp.groupId];
    if (snapshot !== undefined && selectGroupDisplayedArchived(state, snapshot)) continue;
    result.push({
      id: exp.id,
      title: exp.title,
      totalCents: exp.totalCents,
      occurredOn: exp.occurredOn,
      groupName: groupNameOf(snapshot, me.id),
      myShareCents: exp.myShareCents,
      myPaidCents: exp.myPaidCents,
    });
  }
  return result;
}

let recentExpensesCache: RecentExpensesCache | null = null;

/**
 * The home screen's "Contas recentes" section. Cached on the identities it
 * reads, so unrelated writes (activity, reads, conversation merges) keep the
 * previous array and the home screen does not re-render.
 */
export function selectHomeRecentBills(state: AppState): RecentExpenseItem[] {
  const cache = recentExpensesCache;
  if (
    cache !== null &&
    cache.list === state.myExpenses &&
    cache.expenses === state.expenses &&
    cache.groups === state.groups &&
    cache.ledgerRead === state.ledgerRead &&
    cache.me === state.me
  ) {
    return cache.bills;
  }
  const bills = selectRecentExpenses(state, 3);
  recentExpensesCache = {
    list: state.myExpenses,
    expenses: state.expenses,
    groups: state.groups,
    ledgerRead: state.ledgerRead,
    me: state.me,
    bills,
  };
  return bills;
}
