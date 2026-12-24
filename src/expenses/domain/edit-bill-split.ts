import type { DraftSplit } from "@/expenses/domain/expense-draft";
import { allocateByBasisPoints, splitEvenly } from "@/shared/kernel/allocation";

export function equalBillSplits(totalCents: number, userIds: readonly string[]): DraftSplit[] {
  const cents = splitEvenly(totalCents, userIds.length);
  return userIds.map((userId, index) => ({
    userId,
    splitType: "equal",
    value: 100 / userIds.length,
    computedAmountCents: cents[index],
  }));
}

export function percentBillSplits(
  totalCents: number,
  assignments: readonly { userId: string; basisPoints: number }[],
): DraftSplit[] | null {
  const allocation = allocateByBasisPoints(totalCents, assignments.map(({ basisPoints }) => basisPoints));
  if (!allocation.ok) return null;
  return assignments.map(({ userId, basisPoints }, index) => ({
    userId,
    splitType: "percentage",
    value: basisPoints / 100,
    computedAmountCents: allocation.value[index],
  }));
}

export function fixedBillSplits(assignments: readonly { userId: string; amountCents: number }[]): DraftSplit[] {
  return assignments.map(({ userId, amountCents }) => ({
    userId,
    splitType: "fixed",
    value: amountCents,
    computedAmountCents: amountCents,
  }));
}

export function sameBillSplits(a: readonly DraftSplit[], b: readonly DraftSplit[]): boolean {
  return a.length === b.length && a.every((split, index) => {
    const other = b[index];
    return (
      split.userId === other.userId &&
      split.splitType === other.splitType &&
      split.value === other.value &&
      split.computedAmountCents === other.computedAmountCents
    );
  });
}
