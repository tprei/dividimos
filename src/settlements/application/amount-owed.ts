import { selectTransfers } from "@/groups/application/group-transfers";
import { selectMoneyRead, selectGroup } from "@/groups/application/money-read";
import { guestOwedCents, userNetCents } from "@/ledger/domain/group-balances";
import type { AppState } from "@/store/app-store";

/**
 * Amount of the minimized `fromId → toId` edge, or 0 when a reroute dissolved
 * that pair. Reads through the cached `selectTransfers` so unrelated store
 * updates don't recompute the graph; the still-payable cap is
 * `selectOutstandingCents` in src/groups/domain/debts.ts.
 */
export function selectPairEdgeCents(state: AppState, groupId: string, fromId: string, toId: string): number {
  for (const transfer of selectTransfers(state, groupId)) {
    if (transfer.fromId === fromId && transfer.toId === toId) return transfer.amountCents;
  }
  return 0;
}

/**
 * No receipt unless the money read is ready and the guest is still on the
 * expense: a stale or former guest must not be offered a settlement.
 */
export function selectGuestReceiptCents(state: AppState, groupId: string, guestId: string, creditorId: string): number {
  if (selectMoneyRead(state, groupId) !== "ready") return 0;
  if (!selectGroup(state, groupId)?.guests.some((guest) => guest.id === guestId)) return 0;
  return selectPairEdgeCents(state, groupId, guestId, creditorId);
}

/** Everything a member owes in the group, whoever it is owed to: the most they can pay anyone. */
export function selectMemberDebtCents(state: AppState, groupId: string, userId: string): number {
  return Math.max(0, -userNetCents(selectGroup(state, groupId)?.balances ?? [], userId));
}

/** Everything the guest owes in the group, whoever it is owed to: the most they can pay anyone. */
export function selectGuestDebtCents(state: AppState, groupId: string, guestId: string): number {
  return guestOwedCents(selectGroup(state, groupId)?.balances ?? [], guestId);
}
