import type { DraftSplit } from "@/expenses/domain/expense-draft";
import { centsToBasisPoints, FULL_PERCENT_BASIS_POINTS } from "@/expenses/domain/item-division";
import { allocateByBasisPoints, allocateByWeights, splitEvenly } from "@/shared/kernel/allocation";

const PERCENT_STEPS = [100, 10, 1] as const;
const QUARTER_PERCENT = 25;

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
  const allocation = allocateByBasisPoints(
    totalCents,
    assignments.map(({ basisPoints }) => basisPoints),
  );
  if (!allocation.ok) return null;
  return assignments.map(({ userId, basisPoints }, index) => ({
    userId,
    splitType: "percentage",
    value: basisPoints / 100,
    computedAmountCents: allocation.value[index],
  }));
}

/**
 * The percentages somebody most likely typed to get these parts, because a saved bill only keeps the cents. Quarters of
 * a percent that give the cents with nothing to round come first. Finer ones fit a small total by chance, so after that
 * the roundest that give the same cents win. In both, people with equal parts may have shared an even rest.
 */
export function percentagesOfParts(parts: readonly number[]): readonly number[] | null {
  const totalCents = parts.reduce((sum, cents) => sum + cents, 0);
  const nearest = allocateByWeights(FULL_PERCENT_BASIS_POINTS, parts);
  if (!nearest.ok) return null;
  const nobody = parts.map(() => false);
  const peopleWithEqualParts = [...new Set(parts)]
    .filter((least) => least > 0)
    .map((least) => parts.map((cents) => cents === least || cents === least + 1))
    .sort((a, b) => b.filter(Boolean).length - a.filter(Boolean).length);
  const givesParts = (percentages: readonly number[]): boolean => {
    const given = allocateByBasisPoints(totalCents, percentages);
    return given.ok && given.value.every((cents, index) => cents === parts[index]);
  };

  const closest = parts.map((cents) => centsToBasisPoints(cents, totalCents));
  const isExactQuarter = parts.map(
    (cents) => (cents * FULL_PERCENT_BASIS_POINTS) % (totalCents * QUARTER_PERCENT) === 0,
  );
  for (const sharesRest of peopleWithEqualParts) {
    const percentages = withRestShared(closest, sharesRest);
    const isTyped = isExactQuarter.every((isExact, index) => isExact || sharesRest[index]);
    if (isTyped && givesParts(percentages)) return percentages;
  }
  for (const step of PERCENT_STEPS) {
    const roundest = closest.map((percentage) => Math.round(percentage / step) * step);
    for (const sharesRest of [nobody, ...peopleWithEqualParts]) {
      const percentages = withRestShared(roundest, sharesRest);
      if (givesParts(percentages)) return percentages;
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
  return (
    a.length === b.length &&
    a.every((split, index) => {
      const other = b[index];
      return (
        split.userId === other.userId &&
        split.splitType === other.splitType &&
        split.value === other.value &&
        split.computedAmountCents === other.computedAmountCents
      );
    })
  );
}
