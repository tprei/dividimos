import type { DebtRow } from "@/groups/domain/debts";
import type { Settlement } from "@/ledger/domain/settlement-record";

/** A Pix code the viewer copied to pay someone and has not said yet whether it went through. */
export interface CopiedPix {
  groupId: string;
  counterpartyId: string;
  copiedAt: string;
  /** Only while the app stays open: money is never written to the device in the clear. */
  cents?: number;
  sealedCents?: string;
}

/** After this long, "did you pay?" is no longer a useful question. */
const ASK_FOR_MS = 3 * 24 * 60 * 60 * 1000;

export function stillWorthAsking(copies: readonly CopiedPix[], nowMs: number): CopiedPix[] {
  return copies.filter((copy) => nowMs - Date.parse(copy.copiedAt) < ASK_FOR_MS);
}

export function withoutCopy(copies: readonly CopiedPix[], groupId: string, counterpartyId: string): CopiedPix[] {
  return copies.filter((copy) => copy.groupId !== groupId || copy.counterpartyId !== counterpartyId);
}

function paidSince(copy: CopiedPix, meId: string, settlements: readonly Settlement[]): boolean {
  const copiedAt = Date.parse(copy.copiedAt);
  return settlements.some(
    (payment) =>
      payment.fromKind === "user" &&
      payment.fromId === meId &&
      payment.toUserId === copy.counterpartyId &&
      Date.parse(payment.createdAt) > copiedAt,
  );
}

/** The first copied Pix not paid since and whose debt is still open, together with that debt. */
export function debtAwaitingPix(
  rows: readonly DebtRow[],
  copies: readonly CopiedPix[],
  meId: string,
  groups: Readonly<Record<string, { settlements: readonly Settlement[] }>>,
): { debt: DebtRow; copy: CopiedPix } | null {
  for (const copy of copies) {
    if (paidSince(copy, meId, groups[copy.groupId]?.settlements ?? [])) continue;
    const debt = rows.find((row) =>
      row.direction === "owes" &&
      !row.counterpartyDeparted &&
      row.groupId === copy.groupId &&
      row.counterpartyId === copy.counterpartyId);
    if (debt) return { debt, copy };
  }
  return null;
}
