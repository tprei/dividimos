import { evenSplitBalance, splitBalanceFromShares, type SplitBalance } from "@/expenses/domain/split-balance";
import { percentToTicks } from "@/rooms/domain/claims";
import type { AssignmentItemShare } from "@/rooms/domain/room";

const SMALLEST_PERCENT = 5;
const LARGEST_PERCENT = 95;
const LEAST_SHARE_PERCENT = 1;
const FULL_BASIS_POINTS = 10_000;

export interface GroupSplit {
  least: number;
  above: SplitBalance;
}

export function pairSplit(
  capacity: number,
  shares: readonly AssignmentItemShare[],
  participantId: string,
  percent: number,
): AssignmentItemShare[] {
  const clamped = Math.min(LARGEST_PERCENT, Math.max(SMALLEST_PERCENT, Math.round(percent)));
  const own = percentToTicks(capacity, clamped);
  return shares.map((share) => ({
    participantId: share.participantId,
    ticks: share.participantId === participantId ? own : capacity - own,
  }));
}

export function groupSplit(capacity: number, shares: readonly AssignmentItemShare[]): GroupSplit {
  const least = Math.min(percentToTicks(capacity, LEAST_SHARE_PERCENT), ...shares.map(({ ticks }) => ticks));
  const ids = shares.map(({ participantId }) => participantId);
  const total = capacity - least * ids.length;
  const held = Object.fromEntries(shares.map(({ participantId, ticks }) => [participantId, ticks - least]));
  const even = evenSplitBalance(total, ids);
  return { least, above: ids.length < 2 ? even : splitBalanceFromShares(total, ids, held) };
}

export function groupShares({ least, above }: GroupSplit): AssignmentItemShare[] {
  return above.ids.map((participantId) => ({ participantId, ticks: least + above.shares[participantId] }));
}

export function sameShares(left: readonly AssignmentItemShare[], right: readonly AssignmentItemShare[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      ({ participantId, ticks }, index) =>
        participantId === right[index].participantId && ticks === right[index].ticks,
    )
  );
}

export function ticksToBasisPoints(capacity: number, ticks: number): number {
  return Math.round((ticks * FULL_BASIS_POINTS) / capacity);
}

export function basisPointsToTicks(capacity: number, basisPoints: number): number {
  return Math.round((capacity * basisPoints) / FULL_BASIS_POINTS);
}
