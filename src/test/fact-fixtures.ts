import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type {
  ContentV1,
  DecryptedExpenseVersion,
  DecryptedMembership,
  DecryptedSettlement,
  DecryptedSettlementVoid,
  MoneyV1,
} from "@/ledger/domain/facts";
import type { ExpenseVersionMetadata } from "@/ledger/infrastructure/fact-envelope";

const RECORDED_AT = "2026-11-02T10:00:00.000Z";

export function moneyV1(
  fields: Pick<MoneyV1, "totalCents" | "participants" | "shares" | "payers"> & Partial<MoneyV1>,
): MoneyV1 {
  return { v: 1, expenseType: "single_amount", assignmentRoomId: null, ...fields };
}

export function contentV1(title: string, fields: Partial<ContentV1> = {}): ContentV1 {
  return {
    v: 1,
    title,
    merchantName: null,
    occurredOn: "2026-11-01",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    items: [],
    itemAssignments: null,
    splitMethod: "equal",
    ...fields,
  };
}

export function membershipFact(
  fields: Pick<DecryptedMembership, "seq" | "groupId" | "userId"> & Partial<DecryptedMembership>,
): DecryptedMembership {
  return { kind: "membership", change: "accepted", createdAt: RECORDED_AT, ...fields };
}

export function joinedFacts(
  groupId: string,
  userIds: readonly string[],
  createdAt = RECORDED_AT,
): DecryptedMembership[] {
  return userIds.map((userId, index) => membershipFact({ seq: index + 1, groupId, userId, createdAt }));
}

export function expenseFact(
  fields: Pick<DecryptedExpenseVersion, "seq" | "groupId" | "expenseId" | "authorId" | "money"> &
    Partial<DecryptedExpenseVersion>,
): DecryptedExpenseVersion {
  const { money } = fields;
  const participants = money?.participants ?? [];
  return {
    kind: "expense_version",
    versionNo: 1,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: participants.flatMap((entry) => (entry.kind === "user" ? [entry.userId] : [])).sort(),
    guestIds: participants.flatMap((entry) => (entry.kind === "guest" ? [entry.guestId] : [])).sort(),
    moneyJson: money === null ? null : encodeMoneyV1(money),
    signatureValid: true,
    createdAt: RECORDED_AT,
    ...fields,
  };
}

export function settlementFact({
  amountCents,
  ...fields
}: Pick<DecryptedSettlement, "seq" | "groupId" | "settlementId" | "fromId" | "toUserId"> &
  Partial<DecryptedSettlement> & { amountCents: number }): DecryptedSettlement {
  const allowOverpay = fields.allowOverpay ?? false;
  return {
    kind: "settlement",
    operationId: fields.settlementId,
    fromKind: "user",
    authorId: fields.fromId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay,
    money: { v: 1, amountCents, allowOverpay },
    signatureValid: true,
    createdAt: RECORDED_AT,
    ...fields,
  };
}

export function voidFact(
  fields: Pick<DecryptedSettlementVoid, "seq" | "groupId" | "settlementId" | "authorId"> &
    Partial<DecryptedSettlementVoid>,
): DecryptedSettlementVoid {
  return { kind: "settlement_void", authorGeneration: 1, signatureValid: true, createdAt: RECORDED_AT, ...fields };
}

export function expenseMetadata(
  fields: Pick<ExpenseVersionMetadata, "seq" | "groupId" | "expenseId" | "authorId" | "participantUserIds"> &
    Partial<ExpenseVersionMetadata>,
): ExpenseVersionMetadata {
  return {
    kind: "expense_version",
    versionNo: 1,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    guestIds: [],
    createdAt: RECORDED_AT,
    ...fields,
  };
}
