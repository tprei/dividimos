import type { ParticipantKind } from "@/ledger/domain/balances";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import {
  activeCurrentOf,
  compareParticipantRows,
  participantIndexForViewer,
} from "@/ledger/domain/group-balances";
import { foldKey } from "@/ledger/domain/nets";
import type { SharedBillRef, SharedSpending } from "@/ledger/domain/spending";

const LAST_SHARED_BILLS = 3;

export type GroupSpendingFoldRow =
  | { kind: "user"; participantId: string; shareCents: number; paidCents: number }
  | { kind: "guest"; participantId: string; displayName: string; shareCents: number; paidCents: number };

export type GroupSpendingFold = {
  totalCents: number;
  expenseCount: number;
  participants: GroupSpendingFoldRow[];
};

/**
 * Share totals over active valid expenses, shaped like the overview spending
 * read: every accepted member gets a row (zeros included), claimed guests
 * count toward their claimer, rows order `(kind, participantId)`. User
 * profiles stay presentation data; the fold only knows ids and names.
 */
export function groupSpendingOf(state: GroupLedgerState): GroupSpendingFold {
  const rows = new Map<string, GroupSpendingFoldRow>();
  const addShare = (
    kind: ParticipantKind,
    participantId: string,
    shareCents: number,
    paidCents: number,
    displayName?: string,
  ): void => {
    const key = foldKey(kind, participantId);
    const row = rows.get(key);
    if (row === undefined) {
      rows.set(
        key,
        kind === "guest"
          ? { kind, participantId, displayName: displayName ?? "", shareCents, paidCents }
          : { kind, participantId, shareCents, paidCents },
      );
      return;
    }
    row.shareCents += shareCents;
    row.paidCents += paidCents;
    if (kind === "guest" && displayName !== undefined) {
      (row as Extract<GroupSpendingFoldRow, { kind: "guest" }>).displayName = displayName;
    }
  };

  let totalCents = 0;
  let expenseCount = 0;
  for (const entry of state.expenses.values()) {
    const current = activeCurrentOf(entry);
    if (current === null) continue;
    totalCents += current.money.totalCents;
    expenseCount += 1;
    current.money.participants.forEach((participant, index) => {
      const shareCents = current.money.shares[index] ?? 0;
      const paidCents = current.money.payers.reduce((sum, payer) => sum + (payer.participantIndex === index ? payer.amountCents : 0), 0);
      if (participant.kind === "user") {
        addShare("user", participant.userId, shareCents, paidCents);
        return;
      }
      const claimerId = state.guestClaims.get(participant.guestId);
      if (claimerId === undefined) {
        addShare("guest", participant.guestId, shareCents, paidCents, participant.displayName);
      } else {
        addShare("user", claimerId, shareCents, paidCents);
      }
    });
  }
  for (const [userId, status] of state.members) {
    if (status !== "accepted") continue;
    addShare("user", userId, 0, 0);
  }

  return {
    totalCents,
    expenseCount,
    participants: Array.from(rows.values()).sort(compareParticipantRows),
  };
}

export function sharedSpendingBetween(
  state: GroupLedgerState,
  viewerId: string,
  otherUserId: string,
): SharedSpending {
  let expenseCount = 0;
  let totalCents = 0;
  let myShareCents = 0;
  let theirShareCents = 0;
  const bills: SharedBillRef[] = [];
  for (const [id, entry] of state.expenses) {
    const current = activeCurrentOf(entry);
    if (current === null) continue;
    const mine = participantIndexForViewer(state, current.money, viewerId);
    const theirs = participantIndexForViewer(state, current.money, otherUserId);
    if (mine < 0 || theirs < 0) continue;
    expenseCount += 1;
    totalCents += current.money.totalCents;
    myShareCents += current.money.shares[mine] ?? 0;
    theirShareCents += current.money.shares[theirs] ?? 0;
    bills.push({ id, createdAt: entry.createdAt ?? current.createdAt });
  }
  return { expenseCount, totalCents, myShareCents, theirShareCents, lastBills: newestBills(bills) };
}

function newestBills(bills: SharedBillRef[]): SharedBillRef[] {
  return bills
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .slice(0, LAST_SHARED_BILLS);
}

export function sumSharedSpending(parts: readonly SharedSpending[]): SharedSpending {
  const total: SharedSpending = { expenseCount: 0, totalCents: 0, myShareCents: 0, theirShareCents: 0, lastBills: [] };
  for (const part of parts) {
    total.expenseCount += part.expenseCount;
    total.totalCents += part.totalCents;
    total.myShareCents += part.myShareCents;
    total.theirShareCents += part.theirShareCents;
  }
  return { ...total, lastBills: newestBills(parts.flatMap((part) => part.lastBills)) };
}
