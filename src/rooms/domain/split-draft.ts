import { claimQuantityLabel, MULTI_UNIT_MILLIUNITS } from "@/rooms/domain/claim-quantity";
import { ROOM_TICKS_PER_MILLIUNIT, ROOM_TICKS_PER_UNIT } from "@/rooms/domain/claim-ticks";
import { isEvenSplit, shareToPercent, sliderTicks } from "@/rooms/domain/claims";
import type { AssignmentItemShare, RoomItem, RoomParticipant } from "@/rooms/domain/room";

export type SplitMode = "equal" | "custom";

export function capacityOf(item: Pick<RoomItem, "quantityMilliunits">): number {
  return item.quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT;
}

/** Several units are handed out one by one. A single one is split by proportion. */
export function isMultiUnit(item: Pick<RoomItem, "quantityMilliunits">): boolean {
  return item.quantityMilliunits >= MULTI_UNIT_MILLIUNITS;
}

export function initialSplitMode(capacity: number, shares: AssignmentItemShare[], focus: string | null): SplitMode {
  if (focus) return "custom";
  if (shares.length === 0 || isEvenSplit(capacity, shares)) return "equal";
  return "custom";
}

/** What one person's slider stands for, in ticks. */
export function ticksForSlider(
  item: RoomItem,
  shares: readonly AssignmentItemShare[],
  participantId: string,
  value: number,
): number {
  const whole = Math.round(value);
  if (isMultiUnit(item)) return whole * ROOM_TICKS_PER_UNIT;
  const others = shares.filter((share) => share.participantId !== participantId).map((share) => share.ticks);
  return sliderTicks(capacityOf(item), whole, others);
}

export interface SplitPerson {
  person: RoomParticipant;
  label: string;
  selected: boolean;
  sweepDegrees: number;
  quantity: string;
  amount: number | undefined;
  sliderValue: number;
}

export function splitPeople({ item, participants, shares, labels, selfParticipantId, amounts }: {
  item: RoomItem;
  participants: readonly RoomParticipant[];
  shares: readonly AssignmentItemShare[];
  labels: ReadonlyMap<string, string>;
  selfParticipantId: string;
  amounts: ReadonlyMap<string, number> | null;
}): SplitPerson[] {
  const capacity = capacityOf(item);
  const ticksById = new Map(shares.map(({ participantId, ticks }) => [participantId, ticks]));
  return participants.map((person) => {
    const ticks = ticksById.get(person.id) ?? 0;
    const fallbackLabel = person.id === selfParticipantId ? "Você" : person.displayName;
    return {
      person,
      label: labels.get(person.id) ?? fallbackLabel,
      selected: ticksById.has(person.id),
      sweepDegrees: (ticks / capacity) * 360,
      quantity: claimQuantityLabel(item.quantityMilliunits, ticks),
      amount: amounts?.get(person.id),
      sliderValue: isMultiUnit(item) ? ticks / ROOM_TICKS_PER_UNIT : shareToPercent(capacity, ticks),
    };
  });
}
