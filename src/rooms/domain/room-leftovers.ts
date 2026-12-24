import type { AmountExplanation, AmountOperand } from "@/expenses/domain/amount-explanation";
import { splitTicksEvenly } from "@/rooms/domain/claims";
import type { RoomSnapshot, RoomClaim, RoomItem } from "@/rooms/domain/room";
import { projectRoomMoney, serviceFeeLabel, peopleLabel, capacityTicks } from "@/rooms/domain/room-preview";
import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import type { ValidationResult } from "@/shared/kernel/result";

/** Per-person amount of dividing the leftovers of the given items equally, service fee included. */
export function previewLeftoverSplit(
  room: RoomSnapshot,
  itemIds: readonly string[],
  participantIds: readonly string[],
): ValidationResult<{ perPersonCents: number; explanation: AmountExplanation }, ExpenseMoneyIssue> {
  const before = projectRoomMoney(room);
  if (!before.ok) return before;
  const beforeMoney = before.value;
  const chosen = room.participants
    .filter((participant) => !participant.removed && participantIds.includes(participant.id))
    .sort((a, b) => a.ordinal - b.ordinal);
  const leftoverItems = room.items.filter(
    (item) => itemIds.includes(item.id) && beforeMoney.byItem[item.id].remainingTicks > 0,
  );
  if (chosen.length === 0 || leftoverItems.length === 0) {
    return { ok: true, value: { perPersonCents: 0, explanation: { operands: [], resultCents: 0 } } };
  }
  const chosenIds = chosen.map((participant) => participant.id);
  const claims: RoomClaim[] = [...room.claims];
  for (const item of leftoverItems) {
    const shares = splitTicksEvenly(beforeMoney.byItem[item.id].remainingTicks, chosenIds);
    for (const share of shares) {
      const index = claims.findIndex(
        (claim) => claim.itemId === item.id && claim.participantId === share.participantId,
      );
      if (index === -1) {
        claims.push({ itemId: item.id, participantId: share.participantId, ticks: share.ticks });
      } else {
        claims[index] = { ...claims[index], ticks: claims[index].ticks + share.ticks };
      }
    }
  }
  const after = projectRoomMoney({ ...room, claims });
  if (!after.ok) return after;
  const afterMoney = after.value;
  const gainCents = (participantId: string): number =>
    afterMoney.byParticipant[participantId].withFeeCents -
    beforeMoney.byParticipant[participantId].withFeeCents;
  const perPersonCents = gainCents(chosenIds[0]);
  const leftoverCents = leftoverItems.reduce(
    (sum, item) => sum + beforeMoney.byItem[item.id].unclaimedCents,
    0,
  );
  const chosenGainCents = chosenIds.reduce(
    (sum, participantId) => sum + gainCents(participantId),
    0,
  );
  const feeCents = chosenGainCents - leftoverCents;
  const operands: AmountOperand[] = [{ op: "start", label: "Itens restantes", cents: leftoverCents }];
  if (afterMoney.serviceFeeBasisPoints > 0 && feeCents > 0) {
    operands.push({
      op: "add",
      label: serviceFeeLabel(afterMoney.serviceFeeBasisPoints),
      cents: feeCents,
    });
  }
  operands.push({ op: "divide", label: peopleLabel(chosenIds.length), people: chosenIds });
  return {
    ok: true,
    value: { perPersonCents, explanation: { operands, resultCents: perPersonCents } },
  };
}

export interface RoomLeftoverItem {
  item: RoomItem;
  capacityTicks: number;
  leftoverTicks: number;
}

function ticksHeld(room: RoomSnapshot, itemId: string, participantId: string): number {
  return room.claims
    .filter((claim) => claim.itemId === itemId && claim.participantId === participantId)
    .reduce((sum, claim) => sum + claim.ticks, 0);
}

/** Items with capacity no active participant holds, in ordinal order, with the ticks still free. */
export function roomLeftoverItems(room: RoomSnapshot): RoomLeftoverItem[] {
  const active = new Set(
    room.participants.filter((participant) => !participant.removed).map((participant) => participant.id),
  );
  return [...room.items]
    .sort((a, b) => a.ordinal - b.ordinal)
    .flatMap((item) => {
      const heldTicks = room.claims
        .filter((claim) => claim.itemId === item.id && active.has(claim.participantId))
        .reduce((sum, claim) => sum + claim.ticks, 0);
      const capacity = capacityTicks(item);
      const leftoverTicks = capacity - heldTicks;
      return leftoverTicks > 0 ? [{ item, capacityTicks: capacity, leftoverTicks }] : [];
    });
}

/** Listed leftovers fully taken by this update, each with the first active person whose ticks on it grew. */
export function takenLeftovers(
  before: RoomSnapshot,
  after: RoomSnapshot,
  itemIds: readonly string[],
): { itemId: string; participantId: string }[] {
  const leftoverBefore = new Set(roomLeftoverItems(before).map(({ item }) => item.id));
  const leftoverAfter = new Set(roomLeftoverItems(after).map(({ item }) => item.id));
  const takers = after.participants
    .filter((participant) => !participant.removed)
    .sort((a, b) => a.ordinal - b.ordinal);
  return itemIds.flatMap((itemId) => {
    if (!leftoverBefore.has(itemId) || leftoverAfter.has(itemId)) return [];
    const splitModeBefore = before.items.find((candidate) => candidate.id === itemId)?.splitMode;
    const splitModeAfter = after.items.find((candidate) => candidate.id === itemId)?.splitMode;
    if (splitModeBefore !== splitModeAfter) return [];
    const taker = takers.find(
      (participant) => ticksHeld(after, itemId, participant.id) > ticksHeld(before, itemId, participant.id),
    );
    return taker === undefined ? [] : [{ itemId, participantId: taker.id }];
  });
}
