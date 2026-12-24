import { allocateByBasisPoints, allocateByWeights, allocateEvenly } from "@/shared/kernel/allocation";
import { parseAllocationPercentText } from "@/shared/kernel/decimal-text";
import { centsToBasisPoints, FULL_PERCENT_BASIS_POINTS, percentText } from "@/expenses/domain/item-division";

export interface PercentPreview {
  totalBasisPoints: number;
  remainingBasisPoints: number;
  amounts: readonly number[];
  allocatedTotal: number;
}

export function percentBasisPoints(text: string | undefined): number {
  const parsed = parseAllocationPercentText(text ?? "");
  return parsed.ok ? parsed.value : 0;
}

export function percentLabel(basisPoints: number): string {
  return basisPoints % 100 === 0 ? String(basisPoints / 100) : percentText(basisPoints);
}

export function percentTextsFromAmounts(
  grandTotal: number,
  participantIds: readonly string[],
  amountsById: ReadonlyMap<string, number>,
): Map<string, string> {
  const seed = new Map<string, string>();
  if (grandTotal > 0) {
    const amounts = participantIds.map((id) => amountsById.get(id) ?? 0);
    const paidSum = amounts.reduce((sum, cents) => sum + cents, 0);
    if (paidSum === grandTotal) {
      const bps = allocateByWeights(FULL_PERCENT_BASIS_POINTS, amounts); // exact case: deterministic apportion of 10000bp
      if (bps.ok) participantIds.forEach((id, index) => seed.set(id, percentText(bps.value[index])));
    } else {
      participantIds.forEach((id) => { // partial/over: integer half-up bp, true sum preserved
        const cents = amountsById.get(id) ?? 0;
        if (cents > 0) seed.set(id, percentText(centsToBasisPoints(cents, grandTotal)));
      });
    }
  } // grandTotal === 0 → empty fields, no division by zero
  return seed;
}

export function allocatePercentTexts(
  grandTotal: number,
  participantIds: readonly string[],
  textsById: ReadonlyMap<string, string>,
) {
  return allocateByBasisPoints(
    grandTotal,
    participantIds.map((id) => percentBasisPoints(textsById.get(id))),
  );
}

export function evenPercentTexts(participantIds: readonly string[]): Map<string, string> | null {
  const even = allocateEvenly(FULL_PERCENT_BASIS_POINTS, participantIds.length);
  if (!even.ok) return null;
  const texts = new Map<string, string>();
  participantIds.forEach((id, index) => texts.set(id, percentText(even.value[index])));
  return texts;
}

// Display-only preview: the commit path below still refuses to
// persist anything but an exact 100% split. When it is exact the
// preview uses the same allocator, so the two never disagree.
export function percentPreview(grandTotal: number, basisPointsByUser: readonly number[]): PercentPreview {
  const totalBasisPoints = basisPointsByUser.reduce((sum, bp) => sum + bp, 0);
  const remainingBasisPoints = FULL_PERCENT_BASIS_POINTS - totalBasisPoints;
  const exact =
    remainingBasisPoints === 0
      ? allocateByBasisPoints(grandTotal, basisPointsByUser)
      : null;
  const amounts: readonly number[] =
    exact?.ok === true
      ? exact.value
      : basisPointsByUser.map((bp) =>
          Math.round((grandTotal * bp) / FULL_PERCENT_BASIS_POINTS),
        );
  const allocatedTotal = amounts.reduce((sum, cents) => sum + cents, 0);
  return { totalBasisPoints, remainingBasisPoints, amounts, allocatedTotal };
}

export function offersPercentFill(basisPoints: number, preview: PercentPreview): boolean {
  return basisPoints === 0 && preview.remainingBasisPoints > 0 && preview.totalBasisPoints > 0;
}
