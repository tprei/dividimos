import type {
  DecryptedExpenseVersion,
  DecryptedGuestClaim,
  DecryptedMembership,
  DecryptedSettlement,
  DecryptedSettlementVoid,
  MoneyV1,
  ParticipantV1,
  SettlementMoneyV1,
} from "@/ledger/domain/facts";

export const GROUP_ID = "20000000-0000-0000-0000-000000000003";
export const ROOM_ID = "70000000-0000-0000-0000-000000000001";
const CREATED_AT = "2026-11-02T10:00:00Z";

export const uid = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
export const eid = (n: number): string => `30000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
export const gid = (n: number): string => `60000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
export const sid = (n: number): string => `40000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

export function membershipFact(
  seq: number,
  userId: string,
  change: "invited" | "accepted" | "departed",
): DecryptedMembership {
  return { kind: "membership", seq, groupId: GROUP_ID, userId, change, createdAt: CREATED_AT };
}

export function expenseFact(
  seq: number,
  expenseId: string,
  versionNo: number,
  authorId: string,
  lifecycle: "active" | "deleted",
  money: MoneyV1,
  moneyJson: string,
  overrides?: Partial<Pick<DecryptedExpenseVersion, "schemaVersion" | "signatureValid">>,
): DecryptedExpenseVersion {
  return {
    kind: "expense_version",
    seq,
    groupId: GROUP_ID,
    expenseId,
    versionNo,
    authorId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: overrides?.schemaVersion ?? 1,
    lifecycle,
    participantUserIds: money.participants
      .flatMap((participant) => (participant.kind === "user" ? [participant.userId] : []))
      .sort(),
    guestIds: money.participants
      .flatMap((participant) => (participant.kind === "guest" ? [participant.guestId] : []))
      .sort(),
    money,
    moneyJson,
    signatureValid: overrides?.signatureValid ?? true,
    createdAt: CREATED_AT,
  };
}

export function settlementFact(
  seq: number,
  settlementId: string,
  fromKind: "user" | "guest",
  fromId: string,
  toUserId: string,
  authorId: string,
  money: SettlementMoneyV1,
): DecryptedSettlement {
  return {
    kind: "settlement",
    seq,
    groupId: GROUP_ID,
    settlementId,
    operationId: settlementId,
    fromKind,
    fromId,
    toUserId,
    authorId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: money.allowOverpay,
    money,
    signatureValid: true,
    createdAt: CREATED_AT,
  };
}

export function voidFact(seq: number, settlementId: string, authorId: string): DecryptedSettlementVoid {
  return {
    kind: "settlement_void",
    seq,
    groupId: GROUP_ID,
    settlementId,
    authorId,
    authorGeneration: 1,
    signatureValid: true,
    createdAt: CREATED_AT,
  };
}

export function claimFact(seq: number, guestId: string, userId: string): DecryptedGuestClaim {
  return { kind: "guest_claim", seq, groupId: GROUP_ID, guestId, userId, createdAt: CREATED_AT };
}

export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let drawn = Math.imul(state ^ (state >>> 15), 1 | state);
    drawn = (drawn + Math.imul(drawn ^ (drawn >>> 7), 61 | drawn)) ^ drawn;
    return ((drawn ^ (drawn >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(random: () => number, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)];
}

export function shuffled<T>(random: () => number, items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function evenSplit(total: number, count: number): number[] {
  const base = Math.floor(total / count);
  const rest = total % count;
  return Array.from({ length: count }, (_, index) => (index < rest ? base + 1 : base));
}

export function moneyOf(
  participants: ParticipantV1[],
  shares: number[],
  payers: { participantIndex: number; amountCents: number }[],
  totalCents: number,
  assignmentRoomId: string | null,
): MoneyV1 {
  return { v: 1, expenseType: "single_amount", totalCents, participants, shares, payers, assignmentRoomId };
}
