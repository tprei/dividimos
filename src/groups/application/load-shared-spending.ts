import { sharedSpendingBetween, sumSharedSpending } from "@/ledger/domain/group-spending";
import { useAppStore } from "@/store/app-store";
import { sharedSpendingReadKey } from "@/store/read-keys";
import type { SharedSpending } from "@/ledger/domain/spending";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import { expenseSummariesOf } from "@/ledger/domain/ledger-views";
import { RequestError } from "@/shared/kernel/request-error";
import { contentsFor, currentViewerId, heldLedger } from "@/ledger/application/ready-ledger";
import { acceptedGroupIds } from "@/groups/application/accepted-groups";
import { beginRead, coalescedRead, trackedRead } from "@/store/read-status";

interface GroupBills {
  groupId: string;
  lastSeq: number;
  summaries: ExpenseSummary[];
}

async function readSharedSpending(userId: string): Promise<{ spending: SharedSpending; bills: GroupBills[] }> {
  const viewerId = await currentViewerId();
  if (userId === viewerId) throw new RequestError("invalid_argument");
  const states = await Promise.all(acceptedGroupIds(viewerId).map(heldLedger));
  const spending = sumSharedSpending(states.map((state) => sharedSpendingBetween(state, viewerId, userId)));
  const named = new Set(spending.lastBills.map(({ id }) => id));
  const bills = await Promise.all(
    states.map(async (state) => {
      const refs = [...named].flatMap((expenseId) => {
        const current = state.expenses.get(expenseId)?.current;
        return current ? [{ expenseId, versionNo: current.versionNo }] : [];
      });
      const { groupId, lastSeq } = state;
      if (refs.length === 0) return { groupId, lastSeq, summaries: [] };
      const contents = await contentsFor(groupId, refs);
      return {
        groupId,
        lastSeq,
        summaries: expenseSummariesOf({ state, contents, viewerId }).filter(({ id }) => named.has(id)),
      };
    }),
  );
  return { spending, bills };
}

/** Drops the bills of a group whose ledger moved on while they were being read. */
function stillCurrent(bills: readonly GroupBills[]): ExpenseSummary[] {
  const { ledgerRead } = useAppStore.getState();
  return bills.flatMap(({ groupId, lastSeq, summaries }) => {
    const held = ledgerRead[groupId];
    return held?.kind === "ready" && held.lastSeq > lastSeq ? [] : summaries;
  });
}

/** Sums every accepted group's fold, so no total is published while any of them is unreadable. */
export function loadSharedSpending(userId: string): Promise<void> {
  const key = sharedSpendingReadKey(userId);
  return coalescedRead(key, async () => {
    const attempt = beginRead(key);
    await trackedRead(
      key,
      attempt,
      () => readSharedSpending(userId),
      ({ spending, bills }) => useAppStore.getState().applySharedSpending(userId, spending, stillCurrent(bills)),
    );
  });
}
