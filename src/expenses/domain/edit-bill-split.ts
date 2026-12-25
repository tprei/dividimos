import type { DraftSplit } from "@/expenses/domain/expense-draft";
import { centsToBasisPoints, FULL_PERCENT_BASIS_POINTS } from "@/expenses/domain/item-division";
import { allocateByBasisPoints, allocateByWeights, splitEvenly } from "@/shared/kernel/allocation";

const PERCENT_STEPS = [100, 10, 1] as const;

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

export function percentagesOfParts(parts: readonly number[]): readonly number[] | null {
  const totalCents = parts.reduce((sum, cents) => sum + cents, 0);
  const nearest = allocateByWeights(FULL_PERCENT_BASIS_POINTS, parts);
  if (!nearest.ok) return null;
  const nobody = parts.map(() => false);
  const peopleWithEqualParts = [...new Set(parts)]
    .filter((least) => least > 0)
    .map((least) => parts.map((cents) => cents === least || cents === least + 1));
  for (const step of PERCENT_STEPS) {
    const roundest = parts.map((cents) => Math.round(centsToBasisPoints(cents, totalCents) / step) * step);
    for (const sharesRest of [nobody, ...peopleWithEqualParts]) {
      const percentages = withRestShared(roundest, sharesRest);
      const given = allocateByBasisPoints(totalCents, percentages);
      if (given.ok && given.value.every((cents, index) => cents === parts[index])) return percentages;
    }
  }
  return nearest.value;
}

function withRestShared(percentages: readonly number[], sharesRest: readonly boolean[]): number[] {
  const typed = percentages.reduce((sum, percentage, index) => (sharesRest[index] ? sum : sum + percentage), 0);
  const rest = splitEvenly(FULL_PERCENT_BASIS_POINTS - typed, sharesRest.filter(Boolean).length);
  let next = 0;
  return percentages.map((percentage, index) => (sharesRest[index] ? rest[next++] : percentage));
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
