import {
  appendPage,
  type ExpenseListState,
  mergeExpenseHealth,
  reloadedList,
  summaryFromDetail,
  upsertSummaries,
} from "@/expenses/domain/expense-list";
import type { ExpenseDetail, ExpensePage, ExpenseReadHealth, ExpenseSummary } from "@/ledger/domain/expense-record";

export interface ExpensesState {
  expenseLists: Record<string, ExpenseListState>;
  /** Cross-group history for the bills screen, ordered by the server. */
  myExpenses: ExpenseListState;
  expenses: Record<string, ExpenseSummary>;
  expenseDetails: Record<string, ExpenseDetail>;
  /** Display health of projected expenses, keyed by expense id. Runtime only. */
  expenseHealth: Record<string, ExpenseReadHealth>;
}

export const initialExpenses: ExpensesState = {
  expenseLists: {},
  myExpenses: { ids: [], cursor: null, complete: false, total: null },
  expenses: {},
  expenseDetails: {},
  expenseHealth: {},
};

export function withExpenseHealth(
  state: ExpensesState,
  health: Record<string, ExpenseReadHealth>,
): Partial<ExpensesState> {
  return { expenseHealth: mergeExpenseHealth(state.expenseHealth, health) };
}

export function withExpensePage(state: ExpensesState, groupId: string, page: ExpensePage): Partial<ExpensesState> {
  return {
    expenses: upsertSummaries(state.expenses, page.expenses),
    expenseLists: { ...state.expenseLists, [groupId]: appendPage(state.expenseLists[groupId], page) },
  };
}

/** A head load renews the top of the list and its total; an older page extends it. */
export function withMyExpensePage(state: ExpensesState, page: ExpensePage, reset: boolean): Partial<ExpensesState> {
  return {
    expenses: upsertSummaries(state.expenses, page.expenses),
    myExpenses: reset
      ? reloadedList(state.myExpenses, page)
      : { ...appendPage(state.myExpenses, page), total: state.myExpenses.total },
  };
}

/** Null when the store already holds, or has seen recorded, a newer version of this expense. */
export function withExpenseDetail(
  state: ExpensesState,
  detail: ExpenseDetail,
  viewerId: string | null,
): Pick<ExpensesState, "expenseDetails" | "expenses"> | null {
  const { id, lastRecordedVersionNo: incoming } = detail.expense;
  const held = state.expenseDetails[id];
  const recorded = state.expenseHealth[id]?.lastRecordedVersionNo;
  if (held !== undefined && incoming < held.expense.lastRecordedVersionNo) return null;
  if (recorded !== undefined && incoming < recorded) return null;
  const summary = summaryFromDetail(detail, viewerId);
  const listed = state.expenses[summary.id];
  return {
    expenseDetails: { ...state.expenseDetails, [id]: detail },
    // A detail read folded before a version the list already shows never moves the row back.
    expenses: listed !== undefined && listed.versionNo > summary.versionNo
      ? state.expenses
      : upsertSummaries(state.expenses, [summary]),
  };
}

export function expensesWithoutGroup(
  state: ExpensesState,
  groupId: string,
): Pick<ExpensesState, "expenseLists" | "expenses" | "expenseDetails" | "expenseHealth"> {
  const expenseLists = { ...state.expenseLists };
  delete expenseLists[groupId];
  const expenses = Object.fromEntries(
    Object.entries(state.expenses).filter(([, summary]) => summary.groupId !== groupId),
  );
  return {
    expenseLists,
    expenses,
    expenseDetails: Object.fromEntries(
      Object.entries(state.expenseDetails).filter(([, detail]) => detail.expense.groupId !== groupId),
    ),
    expenseHealth: Object.fromEntries(
      Object.entries(state.expenseHealth).filter(([expenseId]) => expenses[expenseId] !== undefined),
    ),
  };
}
