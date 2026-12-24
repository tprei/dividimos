import { sharedSpendingBetween } from "@/ledger/domain/group-spending";
import { useAppStore } from "@/store/app-store";
import { sharedSpendingReadKey } from "@/store/read-keys";
import type { SharedSpending } from "@/ledger/domain/spending";
import { RequestError } from "@/shared/kernel/request-error";
import { completeLedger, currentViewerId } from "@/ledger/application/ready-ledger";
import { acceptedGroupIds } from "@/groups/application/accepted-groups";
import { beginRead, coalescedRead, trackedRead } from "@/store/read-status";

async function readSharedSpending(userId: string): Promise<SharedSpending> {
  const viewerId = await currentViewerId();
  if (userId === viewerId) throw new RequestError("invalid_argument");
  const states = await Promise.all(acceptedGroupIds(viewerId).map(completeLedger));
  const total: SharedSpending = { expenseCount: 0, totalCents: 0, myShareCents: 0, theirShareCents: 0 };
  for (const state of states) {
    const shared = sharedSpendingBetween(state, viewerId, userId);
    total.expenseCount += shared.expenseCount;
    total.totalCents += shared.totalCents;
    total.myShareCents += shared.myShareCents;
    total.theirShareCents += shared.theirShareCents;
  }
  return total;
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
      (spending) => useAppStore.getState().applySharedSpending(userId, spending),
    );
  });
}
