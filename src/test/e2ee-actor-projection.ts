import { type GroupLedgerState } from "@/ledger/domain/fold";
import { balancesOf, pairwiseEdgesOf } from "@/ledger/domain/group-balances";
import type { ExpenseStatus } from "@/ledger/domain/expense-record";
import type { BalanceRow, Transfer, ParticipantKind } from "@/ledger/domain/balances";

export type ActorProjection = {
  balances: BalanceRow[];
  pairwiseEdges: Transfer[];
  settlements: Array<{
    id: string;
    fromKind: ParticipantKind;
    fromId: string;
    toUserId: string;
    amountCents: number;
    voided: boolean;
  }>;
  expenses: Array<{
    expenseId: string;
    versionNo: number;
    lifecycle: ExpenseStatus;
    shares: Array<{ kind: ParticipantKind; id: string; shareCents: number; paidCents: number }>;
  }>;
};

export function actorProjection(state: GroupLedgerState): ActorProjection {
  return {
    balances: balancesOf(state),
    pairwiseEdges: pairwiseEdgesOf(state),
    settlements: [...state.settlements.values()]
      .filter((record) => record.valid)
      .map(({ settlementId: id, fromKind, fromId, toUserId, amountCents, voided }) => ({
        id,
        fromKind,
        fromId,
        toUserId,
        amountCents,
        voided,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    expenses: [...state.expenses.entries()]
      .flatMap(([expenseId, { current, unsupported }]) => {
        if (!current || unsupported) return [];
        const { money, versionNo, lifecycle } = current;
        const paid = new Map(money.payers.map((payer) => [payer.participantIndex, payer.amountCents]));
        return [
          {
            expenseId,
            versionNo,
            lifecycle,
            shares: money.participants
              .map((participant, index) => ({
                kind: participant.kind,
                id: participant.kind === "user" ? participant.userId : participant.guestId,
                shareCents: money.shares[index],
                paidCents: paid.get(index) ?? 0,
              }))
              .sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id)),
          },
        ];
      })
      .sort((a, b) => a.expenseId.localeCompare(b.expenseId)),
  };
}
