import type { DebtRow } from "@/groups/domain/debts";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { PaymentRecord } from "@/ledger/domain/settlement-record";
import { type BillScope, countedForBill, debtRow, openCents } from "./bill-payment";

/** A Pix code the viewer copied to pay someone and has not said yet whether it went through. */
export interface CopiedPix {
  groupId: string;
  counterpartyId: string;
  copiedAt: string;
  /** Only while the app stays open: money is never written to the device in the clear. */
  cents?: number;
  sealedCents?: string;
  /** The bill the code was copied from, so the payment it confirms stays linked to it. */
  billExpenseId?: string;
  /** The bill's payments that already counted at the copy: any other one linked to it answers the copy, whatever its time. */
  countedIds?: string[];
}

/** After this long, "did you pay?" is no longer a useful question. */
const ASK_FOR_MS = 3 * 24 * 60 * 60 * 1000;

export function stillWorthAsking(copies: readonly CopiedPix[], nowMs: number): CopiedPix[] {
  return copies.filter((copy) => nowMs - Date.parse(copy.copiedAt) < ASK_FOR_MS);
}

/** The copies other than this pair's copy for this bill. */
export function withoutShownCopy(copies: readonly CopiedPix[], shown: CopiedPix): CopiedPix[] {
  return copies.filter(
    (copy) =>
      copy.groupId !== shown.groupId ||
      copy.counterpartyId !== shown.counterpartyId ||
      copy.billExpenseId !== shown.billExpenseId,
  );
}

/** Puts the copy first. Each pair keeps one per bill. */
export function withCopy(copies: readonly CopiedPix[], added: CopiedPix): CopiedPix[] {
  return [added, ...withoutShownCopy(copies, added)];
}

/** A payment for a bill leaves the copies of the other bills; one without a bill clears the pair. */
export function withoutCopy(
  copies: readonly CopiedPix[],
  groupId: string,
  counterpartyId: string,
  billExpenseId?: string,
): CopiedPix[] {
  return copies.filter(
    (copy) =>
      copy.groupId !== groupId ||
      copy.counterpartyId !== counterpartyId ||
      (billExpenseId !== undefined && copy.billExpenseId !== undefined && copy.billExpenseId !== billExpenseId),
  );
}

/** The payments that answer the copy: new ones linked to its bill, and unlinked ones made since. */
function answeringPayments(copy: CopiedPix, meId: string, payments: readonly PaymentRecord[]): PaymentRecord[] {
  const copiedAt = Date.parse(copy.copiedAt);
  return payments.filter((payment) => {
    if (payment.fromId !== meId || payment.toUserId !== copy.counterpartyId) return false;
    if (payment.expenseId === null) return Date.parse(payment.createdAt) > copiedAt;
    return payment.expenseId === copy.billExpenseId && !copy.countedIds?.includes(payment.id);
  });
}

/** What the dialog that confirms a bill's copied Pix still asks, as the ledger shows it now. */
export function copiedBillScope(
  copy: CopiedPix & { billExpenseId: string; cents: number },
  meId: string,
  payments: readonly PaymentRecord[] | undefined,
): BillScope {
  const answering = answeringPayments(copy, meId, payments ?? []);
  const answeredCents = answering.reduce((sum, { amountCents }) => sum + amountCents, 0);
  const unlinked = answering.flatMap(({ id, expenseId, amountCents }) =>
    expenseId === null ? [{ id, cents: amountCents }] : [],
  );
  return {
    expenseId: copy.billExpenseId,
    cents: Math.max(copy.cents - answeredCents, 0),
    copiedCents: copy.cents,
    counted: [...countedForBill(payments, copy.billExpenseId, meId, copy.counterpartyId), ...unlinked],
  };
}

function paidSince(copy: CopiedPix, meId: string, group: GroupSnapshot | undefined): boolean {
  if (copy.billExpenseId !== undefined && group?.payments !== undefined) {
    return answeringPayments(copy, meId, group.payments).length > 0;
  }
  const copiedAt = Date.parse(copy.copiedAt);
  return (group?.settlements ?? []).some(
    (payment) =>
      payment.fromKind === "user" &&
      payment.fromId === meId &&
      payment.toUserId === copy.counterpartyId &&
      Date.parse(payment.createdAt) > copiedAt,
  );
}

/** A bill is owed between the two balances, so it needs no simplified debt between these people. */
function billDebt(
  copy: CopiedPix,
  meId: string,
  snapshot: GroupSnapshot | undefined,
  read: LedgerReadStatus | undefined,
): DebtRow | undefined {
  if (snapshot === undefined || read?.kind !== "ready") return undefined;
  const cents = openCents(snapshot, meId, copy.counterpartyId);
  return cents > 0 ? debtRow(snapshot, { userId: copy.counterpartyId, cents }, "owes")[0] : undefined;
}

/** The first copied Pix not paid since and whose debt is still open, together with that debt. */
export function debtAwaitingPix(
  rows: readonly DebtRow[],
  copies: readonly CopiedPix[],
  meId: string,
  groups: Readonly<Record<string, GroupSnapshot>>,
  ledgerRead: Readonly<Record<string, LedgerReadStatus>>,
): { debt: DebtRow; copy: CopiedPix } | null {
  for (const copy of copies) {
    if (paidSince(copy, meId, groups[copy.groupId])) continue;
    const debt =
      copy.billExpenseId !== undefined
        ? billDebt(copy, meId, groups[copy.groupId], ledgerRead[copy.groupId])
        : rows.find(
            (row) =>
              row.direction === "owes" &&
              !row.counterpartyDeparted &&
              row.groupId === copy.groupId &&
              row.counterpartyId === copy.counterpartyId,
          );
    if (debt) return { debt, copy };
  }
  return null;
}
