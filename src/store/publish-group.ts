import type { ExpensesState } from "@/expenses/application/expenses-slice";
import { listFromSeed, mergeExpenseHealth, upsertSummaries } from "@/expenses/domain/expense-list";
import { type GroupsState, isOlderThanHeld } from "@/groups/application/groups-slice";
import type { GroupSnapshot } from "@/groups/domain/group";
import { computeGroupOrder, mergeChatPreview } from "@/groups/domain/group-snapshot";
import type { ExpenseReadHealth } from "@/ledger/domain/expense-record";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";

export interface LedgerProjection {
  snapshot: GroupSnapshot;
  status: LedgerReadStatus;
  health: Record<string, ExpenseReadHealth>;
}

/**
 * A ready read publishes money, and so does a stale paint of a group no read
 * has reached yet; never behind what the store already shows. A locked or
 * failed read keeps the last money. `committed` is the snapshot that landed.
 */
export function publishGroup(
  state: GroupsState & ExpensesState,
  { snapshot, status, health }: LedgerProjection,
): { change: Partial<GroupsState & ExpensesState>; committed?: GroupSnapshot } {
  const id = snapshot.group.id;
  const previous = state.ledgerRead[id];
  if (status.kind === "stale" && previous !== undefined) return { change: {} };
  if (status.kind !== "ready" && status.kind !== "stale") {
    return { change: { ledgerRead: { ...state.ledgerRead, [id]: status } } };
  }
  if (isOlderThanHeld(state, snapshot.group)) return { change: {} };
  if (previous?.kind === "ready" && previous.lastSeq > status.lastSeq) return { change: {} };
  const lastMessage = mergeChatPreview(state.groups[id]?.lastMessage, snapshot.lastMessage);
  const committed = lastMessage === snapshot.lastMessage ? snapshot : { ...snapshot, lastMessage };
  const groups = { ...state.groups, [id]: committed };
  return {
    committed,
    change: {
      groups,
      groupOrder: computeGroupOrder(groups),
      expenses: upsertSummaries(state.expenses, snapshot.recentExpenses),
      expenseLists: {
        ...state.expenseLists,
        [id]: listFromSeed(state.expenseLists[id], snapshot.recentExpenses),
      },
      ledgerRead: { ...state.ledgerRead, [id]: status },
      expenseHealth: mergeExpenseHealth(state.expenseHealth, health),
    },
  };
}
