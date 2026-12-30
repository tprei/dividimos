import type { PublishedGroupRead } from "@/groups/application/group-read-connections";
import {
  emptyGroupLedgerState,
  type ExpenseFoldEntry,
  type GroupLedgerState,
  type SettlementFoldEntry,
} from "@/ledger/domain/fold";

function publishedRead(groupId: string, facts: Partial<GroupLedgerState>): PublishedGroupRead {
  return { groupId, state: { ...emptyGroupLedgerState(groupId), lastSeq: 2, ...facts }, previousHealth: {} };
}

export function ledgerWithPayment(
  groupId: string,
  payment: Pick<SettlementFoldEntry, "operationId" | "authorId" | "toUserId" | "amountCents"> &
    Partial<SettlementFoldEntry>,
): PublishedGroupRead {
  const settlement: SettlementFoldEntry = {
    seq: 2,
    settlementId: payment.operationId,
    fromKind: "user",
    fromId: payment.authorId,
    allowOverpay: false,
    createdAt: "2026-01-02T10:00:00Z",
    valid: true,
    reason: null,
    voided: false,
    voidSeq: null,
    voidedAt: null,
    voidedBy: null,
    ...payment,
  };
  return publishedRead(groupId, { settlements: new Map([[payment.operationId, settlement]]) });
}

export function ledgerWithGuestDebt(
  groupId: string,
  guestId: string,
  creditorId: string,
  cents: number,
): PublishedGroupRead {
  return publishedRead(groupId, {
    rawNets: new Map([
      [`guest:${guestId}`, -cents],
      [`user:${creditorId}`, cents],
    ]),
  });
}

export function ledgerWithExpense(groupId: string, expenseId: string, accepted = true): PublishedGroupRead {
  const expense: ExpenseFoldEntry = {
    creatorId: "me-1",
    createdAt: "2026-01-02T10:00:00Z",
    v1AssignmentRoomId: null,
    lastVersionNo: 1,
    versions: [],
    invalidLatest: !accepted,
    unsupported: false,
    current: accepted
      ? {
          versionNo: 1,
          lifecycle: "active",
          authorId: "me-1",
          createdAt: "2026-01-02T10:00:00Z",
          moneyJson: "",
          participantUserIds: ["me-1", "bob-1"],
          money: {
            v: 1,
            expenseType: "single_amount",
            totalCents: 10000,
            participants: [],
            shares: [],
            payers: [],
            assignmentRoomId: null,
          },
        }
      : null,
  };
  return publishedRead(groupId, { expenses: new Map([[expenseId, expense]]) });
}
