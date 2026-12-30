import { allocateByBasisPoints, allocateEvenly } from "@/shared/kernel/allocation";
import type { DraftItem } from "@/expenses/domain/expense-draft";
import type { DivisionMethod } from "@/ledger/domain/expense-record";

export interface ItemDivisionShare {
  participantId: string;
  cents: number;
  basisPoints?: number;
}

export interface ItemDivisionValue {
  mode: DivisionMethod;
  shares: ItemDivisionShare[];
}

export const FULL_PERCENT_BASIS_POINTS = 10_000;
interface ItemDivisionSplit {
  itemId: string;
  userId: string;
  splitType: DivisionMethod;
  value: number;
  computedAmountCents: number;
}

export function percentText(basisPoints: number): string {
  return (basisPoints / 100).toFixed(2).replace(".", ",");
}

export function centsText(cents: number): string {
  return `${Math.floor(cents / 100)},${(cents % 100).toString().padStart(2, "0")}`;
}

/** `centsBefore`, the sum of the lines above, says who takes the leftover cents: see `splitEvenly`. */
export function equalDivision(
  participantIds: readonly string[],
  cents: number,
  centsBefore = 0,
): ItemDivisionValue | null {
  const shares = allocateEvenly(cents, participantIds.length, centsBefore);
  if (!shares.ok) return null;
  return {
    mode: "equal",
    shares: participantIds.map((participantId, index) => ({ participantId, cents: shares.value[index] })),
  };
}

export function isDivisionValid(value: ItemDivisionValue, cents: number): boolean {
  if (value.shares.length === 0 || !Number.isInteger(cents) || cents < 0) return false;
  const ids = new Set<string>();
  for (const share of value.shares) {
    if (ids.has(share.participantId) || !Number.isInteger(share.cents) || share.cents < 0) return false;
    ids.add(share.participantId);
  }
  if (value.shares.reduce((sum, share) => sum + share.cents, 0) !== cents) return false;
  if (value.mode !== "percentage") return true;
  return (
    value.shares.every(
      (share) =>
        share.basisPoints !== undefined &&
        Number.isInteger(share.basisPoints) &&
        share.basisPoints >= 0 &&
        share.basisPoints <= FULL_PERCENT_BASIS_POINTS,
    ) && value.shares.reduce((sum, share) => sum + (share.basisPoints ?? 0), 0) === FULL_PERCENT_BASIS_POINTS
  );
}

export function divisionForItem(
  item: Pick<DraftItem, "id" | "totalPriceCents">,
  splits: readonly ItemDivisionSplit[],
): ItemDivisionValue | null {
  const itemSplits = splits.filter((split) => split.itemId === item.id);
  if (itemSplits.length === 0) return null;
  const mode = itemSplits[0].splitType;
  if (itemSplits.some((split) => split.splitType !== mode)) return null;
  const value: ItemDivisionValue = {
    mode,
    shares: itemSplits.map((split) => ({
      participantId: split.userId,
      cents: split.computedAmountCents,
      ...(mode === "percentage" ? { basisPoints: Math.round(split.value * 100) } : {}),
    })),
  };
  return isDivisionValid(value, item.totalPriceCents) ? value : null;
}

export function assignedDivisionForItem(
  item: Pick<DraftItem, "id" | "totalPriceCents">,
  splits: readonly ItemDivisionSplit[],
  peopleIds: ReadonlySet<string>,
): ItemDivisionValue | null {
  const division = divisionForItem(item, splits);
  if (!division) return null;
  return division.shares.every((share) => peopleIds.has(share.participantId)) ? division : null;
}

export function isItemAssigned(
  item: Pick<DraftItem, "id" | "totalPriceCents">,
  splits: readonly ItemDivisionSplit[],
  peopleIds: ReadonlySet<string>,
): boolean {
  return assignedDivisionForItem(item, splits, peopleIds) !== null;
}

export function recomputeDivisionShares(value: ItemDivisionValue, cents: number, centsBefore = 0): ItemDivisionValue {
  const participantIds = value.shares.map((share) => share.participantId);
  if (participantIds.length === 0 || value.mode === "fixed") return value;
  if (value.mode === "percentage") {
    const weights = value.shares.map((share) => share.basisPoints ?? 0);
    const allocated = allocateByBasisPoints(cents, weights);
    if (allocated.ok) {
      return {
        mode: value.mode,
        shares: participantIds.map((participantId, index) => ({
          participantId,
          cents: allocated.value[index],
          basisPoints: weights[index],
        })),
      };
    }
  }
  const equal = allocateEvenly(cents, participantIds.length, centsBefore);
  if (!equal.ok) return value;
  return {
    mode: value.mode,
    shares: participantIds.map((participantId, index) => ({ participantId, cents: equal.value[index] })),
  };
}

/**
 * Integer half-up basis points for a centavo share of a total: the seeded
 * percentages always sum to the true share (never re-rounded by consumers).
 */
export function centsToBasisPoints(cents: number, totalCents: number): number {
  if (totalCents <= 0) return 0;
  return Math.floor((cents * FULL_PERCENT_BASIS_POINTS + Math.floor(totalCents / 2)) / totalCents);
}

export interface ShareArc {
  participantId: string;
  /** Whether the person is part of the division at all, even with a zero share. */
  consumed: boolean;
  cents: number;
  basisPoints: number;
  startDegrees: number;
  sweepDegrees: number;
}

/**
 * Each person's share of an item as an arc of one shared circle, clockwise
 * from 12 o'clock. Arcs are laid end to end in `orderedIds` order, so the
 * rings across a row read as a single pie. Angles derive from the exact
 * cents (cumulative, so the last consumer always closes at 360°).
 */
export function shareArcs(orderedIds: readonly string[], division: ItemDivisionValue | null): ShareArc[] {
  const shares = new Map((division?.shares ?? []).map((share) => [share.participantId, share]));
  const totalCents = (division?.shares ?? []).reduce((sum, share) => sum + share.cents, 0);
  const degreesAt = (cents: number) => (totalCents > 0 ? (cents * 360) / totalCents : 0);
  let centsBefore = 0;
  return orderedIds.map((participantId) => {
    const share = shares.get(participantId);
    const cents = share?.cents ?? 0;
    const startDegrees = degreesAt(centsBefore);
    centsBefore += cents;
    return {
      participantId,
      consumed: share !== undefined,
      cents,
      basisPoints: share?.basisPoints ?? centsToBasisPoints(cents, totalCents),
      startDegrees,
      sweepDegrees: degreesAt(centsBefore) - startDegrees,
    };
  });
}

/** "50%", "33,4%", "12,35%": no trailing zeros after the comma. */
export function sharePercentText(basisPoints: number): string {
  const fraction = basisPoints % 100;
  if (fraction === 0) return `${basisPoints / 100}%`;
  const decimals = fraction % 10 === 0 ? String(fraction / 10) : String(fraction).padStart(2, "0");
  return `${Math.floor(basisPoints / 100)},${decimals}%`;
}
