import type { AssignmentItemShare } from "@/rooms/domain/room";

/**
 * Host-side split math for room items: even splits and percent splits, all in
 * raw room ticks.
 *
 * Ticks are safe integers up to 119_999_999_880, so these formulas stay exact
 * with plain number arithmetic: the largest intermediate product
 * (`capacity * percent`, scaled once for half-up rounding) stays below 2^53,
 * and every division divides an exact multiple, so no float rounding can leak
 * into a result. Inputs that cannot come from a decoded room — negative or
 * fractional ticks, non-positive capacity, non-integer or out-of-range
 * percent, duplicate participant ids — throw `RangeError`, matching
 * `claim-ticks.ts`.
 */

function assertTicks(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`invalid ${name}: ${value}`);
  }
}

function assertCapacityTicks(value: number): void {
  assertTicks(value, "capacity ticks");
  if (value === 0) {
    throw new RangeError("invalid capacity ticks: 0");
  }
}

function assertShares(shares: readonly AssignmentItemShare[]): void {
  const seen = new Set<string>();
  for (const share of shares) {
    assertTicks(share.ticks, "share ticks");
    if (seen.has(share.participantId)) {
      throw new RangeError(`duplicate participant id: ${share.participantId}`);
    }
    seen.add(share.participantId);
  }
}

function assertParticipantIds(participantIds: readonly string[]): void {
  const seen = new Set<string>();
  for (const participantId of participantIds) {
    if (seen.has(participantId)) {
      throw new RangeError(`duplicate participant id: ${participantId}`);
    }
    seen.add(participantId);
  }
}

/** Exact `numerator / denominator` rounded half-up, for nonnegative safe integers. */
function halfUpDiv(numerator: number, denominator: number): number {
  const scaled = 2 * numerator + denominator;
  const divisor = 2 * denominator;
  return (scaled - (scaled % divisor)) / divisor;
}

/**
 * Split `ticks` evenly across `participantIds` in input order: everyone gets
 * `floor(ticks / n)` and the first `ticks % n` participants one extra tick,
 * the same convention as `allocateEvenly`. Empty ids split nothing and return
 * `[]`.
 */
export function splitTicksEvenly(
  ticks: number,
  participantIds: readonly string[],
): AssignmentItemShare[] {
  assertTicks(ticks, "claim ticks");
  assertParticipantIds(participantIds);
  const count = participantIds.length;
  if (count === 0) return [];
  const base = (ticks - (ticks % count)) / count;
  const remainder = ticks % count;
  return participantIds.map((participantId, index) => ({
    participantId,
    ticks: base + (index < remainder ? 1 : 0),
  }));
}

/**
 * Whole percent `ticks` represents of `capacityTicks`, rounded half-up and
 * clamped to 0..100.
 */
export function shareToPercent(capacityTicks: number, ticks: number): number {
  assertCapacityTicks(capacityTicks);
  assertTicks(ticks, "claim ticks");
  return Math.min(100, Math.max(0, halfUpDiv(ticks * 100, capacityTicks)));
}

/** Ticks `percent` of `capacityTicks` represents, rounded half-up. */
export function percentToTicks(capacityTicks: number, percent: number): number {
  assertCapacityTicks(capacityTicks);
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new RangeError(`invalid percent: ${percent}`);
  }
  return halfUpDiv(capacityTicks * percent, 100);
}

/**
 * Whether the shares are the even split of `capacityTicks`: at least one
 * positive share, the sum exactly the capacity, and every positive share
 * either `floor(capacity / n)` or `ceil(capacity / n)` for the positive-share
 * count `n` — exactly what `splitTicksEvenly` produces.
 */
export function isEvenSplit(
  capacityTicks: number,
  shares: readonly AssignmentItemShare[],
): boolean {
  assertCapacityTicks(capacityTicks);
  assertShares(shares);
  const positive = shares.filter((share) => share.ticks > 0);
  const count = positive.length;
  if (count === 0) return false;
  const total = shares.reduce((sum, share) => sum + share.ticks, 0);
  if (total !== capacityTicks) return false;
  const base = (capacityTicks - (capacityTicks % count)) / count;
  const top = base + (capacityTicks % count === 0 ? 0 : 1);
  return positive.every((share) => share.ticks === base || share.ticks === top);
}
