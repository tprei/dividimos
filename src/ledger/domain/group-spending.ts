import type { ParticipantKind } from "@/ledger/domain/balances";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import {
  activeCurrentOf,
  compareParticipantRows,
  participantIndexForViewer,
} from "@/ledger/domain/group-balances";
import { foldKey } from "@/ledger/domain/nets";
import type { SharedSpending } from "@/ledger/domain/spending";

export type GroupSpendingFoldRow =
  | { kind: "user"; participantId: string; shareCents: number }
  | { kind: "guest"; participantId: string; displayName: string; shareCents: number };

export type GroupSpendingFold = {
  totalCents: number;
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
    displayName?: string,
  ): void => {
    const key = foldKey(kind, participantId);
    const row = rows.get(key);
    if (row === undefined) {
      rows.set(
        key,
        kind === "guest"
          ? { kind, participantId, displayName: displayName ?? "", shareCents }
          : { kind, participantId, shareCents },
      );
      return;
    }
    row.shareCents += shareCents;
    if (kind === "guest" && displayName !== undefined) {
      (row as Extract<GroupSpendingFoldRow, { kind: "guest" }>).displayName = displayName;
    }
  };

  let totalCents = 0;
  for (const entry of state.expenses.values()) {
    const current = activeCurrentOf(entry);
    if (current === null) continue;
    totalCents += current.money.totalCents;
    current.money.participants.forEach((participant, index) => {
      const shareCents = current.money.shares[index] ?? 0;
      if (participant.kind === "user") {
        addShare("user", participant.userId, shareCents);
        return;
      }
      const claimerId = state.guestClaims.get(participant.guestId);
      if (claimerId === undefined) {
        addShare("guest", participant.guestId, shareCents, participant.displayName);
      } else {
        addShare("user", claimerId, shareCents);
      }
    });
  }
  for (const [userId, status] of state.members) {
    if (status !== "accepted") continue;
    addShare("user", userId, 0);
  }

  return {
    totalCents,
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
  for (const entry of state.expenses.values()) {
    const current = activeCurrentOf(entry);
    if (current === null) continue;
    const mine = participantIndexForViewer(state, current.money, viewerId);
    const theirs = participantIndexForViewer(state, current.money, otherUserId);
    if (mine < 0 || theirs < 0) continue;
    expenseCount += 1;
    totalCents += current.money.totalCents;
    myShareCents += current.money.shares[mine] ?? 0;
    theirShareCents += current.money.shares[theirs] ?? 0;
  }
  return { expenseCount, totalCents, myShareCents, theirShareCents };
}
