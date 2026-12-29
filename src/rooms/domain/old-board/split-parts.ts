import { percentToTicks } from "@/rooms/domain/claims";
import type { AssignmentItemShare } from "@/rooms/domain/room";

const SMALLEST_PERCENT = 5;
const LARGEST_PERCENT = 95;
const MOST_PARTS_FOR_SMALLEST = 20;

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

export function partsOf(shares: readonly AssignmentItemShare[]): number[] {
  const smallest = Math.min(...shares.map(({ ticks }) => ticks));
  const total = shares.reduce((sum, { ticks }) => sum + ticks, 0);
  for (let base = 1; base <= MOST_PARTS_FOR_SMALLEST; base += 1) {
    const parts = shares.map(({ ticks }) => Math.round((ticks / smallest) * base));
    const sum = parts.reduce((running, part) => running + part, 0);
    const fits = shares.every(
      ({ ticks }, index) => Math.abs(ticks * sum - parts[index] * total) <= shares.length * sum,
    );
    if (fits) return parts;
  }
  return shares.map(() => 1);
}

export function splitByParts(
  capacity: number,
  participantIds: readonly string[],
  parts: readonly number[],
): AssignmentItemShare[] {
  const sum = BigInt(parts.reduce((running, part) => running + part, 0));
  const floors = participantIds.map((_, index) => Number((BigInt(capacity) * BigInt(parts[index])) / sum));
  const leftover = floors.reduce((rest, ticks) => rest - ticks, capacity);
  return participantIds.map((participantId, index) => ({
    participantId,
    ticks: floors[index] + (index < leftover ? 1 : 0),
  }));
}
