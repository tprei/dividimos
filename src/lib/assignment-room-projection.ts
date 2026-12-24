import {
  ROOM_TICKS_PER_MILLIUNIT,
  allocateAssignmentItemCents,
} from "@/lib/assignment-room-money";
import { claimQuantityLabel, formatRoomTicks, MULTI_UNIT_MILLIUNITS, TICKS_PER_UNIT } from "@/lib/assignment-room-quantity";
import { splitTicksEvenly } from "@/lib/assignment-room-split";
import { allocateByWeights, allocateEvenly } from "@/shared/kernel/allocation";
import { computeServiceFeeCents, formatServiceFeeBasisPoints } from "@/shared/kernel/service-fee";
import { MAX_EXPENSE_CENTS } from "./currency";
import { type ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import { type ValidationResult } from "@/shared/kernel/result";
import type {
  AssignmentRoomClaim,
  AssignmentRoomItem,
  AssignmentRoomSnapshot,
  AssignmentItemShare,
} from "@/types/assignment-room";

export interface RoomParticipantMoney {
  itemsCents: number;
  withFeeCents: number;
  serviceFeeCents: number;
  fixedFeeCents: number;
  lineCount: number;
}

export interface RoomItemMoney {
  claims: { participantId: string; ticks: number; amountCents: number }[];
  remainingTicks: number;
  unclaimedCents: number;
}

export interface RoomMoneyProjection {
  itemsSubtotalCents: number;
  claimedItemsCents: number;
  unclaimedItemsCents: number;
  unownedLineCount: number;
  totalCents: number;
  serviceFeeBasisPoints: number;
  byParticipant: Record<string, RoomParticipantMoney>;
  byItem: Record<string, RoomItemMoney>;
}

export interface AmountOperand {
  label: string;
  cents?: number;
  people?: string[];
  op: "start" | "add" | "divide" | "multiply";
}

export interface AmountExplanation {
  operands: AmountOperand[];
  resultCents: number;
}

interface LineClaim {
  participantId: string;
  ordinal: number;
  ticks: number;
}

// Sorts after every real participant, so real claims keep the same
// largest-remainder order the final division gives them.
const UNCLAIMED_ORDINAL = Number.MAX_SAFE_INTEGER;
const UNCLAIMED_ID = "\u0000unclaimed";

function capacityTicks(item: AssignmentRoomItem): number {
  return item.quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT;
}

/**
 * Splits one line's cents over its claims plus a virtual claim holding the
 * unowned remainder, so a partial claim owns only its share of the line.
 */
function allocateLine(
  item: AssignmentRoomItem,
  claims: readonly LineClaim[],
): ValidationResult<{ remainingTicks: number; owned: Map<string, number>; unclaimedCents: number }, ExpenseMoneyIssue> {
  const claimedTicks = claims.reduce((sum, claim) => sum + claim.ticks, 0);
  const remainingTicks = capacityTicks(item) - claimedTicks;
  if (remainingTicks < 0) {
    return { ok: false, issue: { code: "allocation_exceeds_total", kind: "combined_shares" } };
  }
  const weighted =
    remainingTicks > 0
      ? [...claims, { participantId: UNCLAIMED_ID, ordinal: UNCLAIMED_ORDINAL, ticks: remainingTicks }]
      : claims;
  const allocated = allocateAssignmentItemCents(item.totalPriceCents, weighted);
  if (!allocated.ok) return allocated;
  const owned = new Map<string, number>();
  let unclaimedCents = 0;
  for (const row of allocated.value) {
    if (row.participantId === UNCLAIMED_ID) unclaimedCents = row.amountCents;
    else owned.set(row.participantId, row.amountCents);
  }
  return { ok: true, value: { remainingTicks, owned, unclaimedCents } };
}

/** Money an open or closed room would split right now, by line and by person. */
export function projectAssignmentRoomMoney(
  room: AssignmentRoomSnapshot,
): ValidationResult<RoomMoneyProjection, ExpenseMoneyIssue> {
  const active = room.participants
    .filter((participant) => !participant.removed)
    .sort((a, b) => a.ordinal - b.ordinal);
  const slotById = new Map(
    active.map((participant, index) => [participant.id, { index, ordinal: participant.ordinal }]),
  );
  const items = [...room.items].sort((a, b) => a.ordinal - b.ordinal);

  const itemsCents = active.map(() => 0);
  const lineCounts = active.map(() => 0);
  const byItem: Record<string, RoomItemMoney> = {};
  let itemsSubtotalCents = 0;
  let unclaimedItemsCents = 0;
  let unownedLineCount = 0;

  for (const item of items) {
    const itemClaims = room.claims.flatMap((claim) => {
      const slot = slotById.get(claim.participantId);
      if (claim.itemId !== item.id || slot === undefined) return [];
      return [{ claim, slot }];
    });
    const lineClaims: LineClaim[] = itemClaims.map(({ claim, slot }) => ({
      participantId: claim.participantId,
      ordinal: slot.ordinal,
      ticks: claim.ticks,
    }));
    const line = allocateLine(item, lineClaims);
    if (!line.ok) return line;

    itemsSubtotalCents += item.totalPriceCents;
    unclaimedItemsCents += line.value.unclaimedCents;
    if (line.value.remainingTicks > 0) unownedLineCount += 1;
    byItem[item.id] = {
      claims: itemClaims.map(({ claim, slot }) => {
        const amountCents = line.value.owned.get(claim.participantId) ?? 0;
        itemsCents[slot.index] += amountCents;
        if (claim.ticks > 0) lineCounts[slot.index] += 1;
        return { participantId: claim.participantId, ticks: claim.ticks, amountCents };
      }),
      remainingTicks: line.value.remainingTicks,
      unclaimedCents: line.value.unclaimedCents,
    };
  }

  const serviceFee = computeServiceFeeCents(itemsSubtotalCents, room.serviceFeeBasisPoints);
  if (!serviceFee.ok) return serviceFee;
  const totalCents = itemsSubtotalCents + serviceFee.value + room.fixedFeeCents;
  if (totalCents > (MAX_EXPENSE_CENTS as number)) {
    return { ok: false, issue: { code: "derived_amount_out_of_range", field: "grand_total" } };
  }
  // The unowned bucket carries its weighted slice of the service fee (it will
  // land on whoever takes those items) and none of the per-person fixed fee.
  // Fee remainder cents follow canonicalRoomPayload's users-first order, so the board matches what finalize records.
  const feeOrder = active
    .map((participant, index) => ({ index, guest: participant.isGuest ? 1 : 0 }))
    .sort((a, b) => a.guest - b.guest || a.index - b.index)
    .map(({ index }) => index);
  const serviceShares = allocateByWeights(serviceFee.value, [
    ...feeOrder.map((index) => itemsCents[index]),
    unclaimedItemsCents,
  ]);
  if (!serviceShares.ok) return serviceShares;
  const fixedShares = allocateEvenly(room.fixedFeeCents, active.length);
  if (!fixedShares.ok) return fixedShares;
  const serviceFeeByIndex = active.map(() => 0);
  const fixedFeeByIndex = active.map(() => 0);
  feeOrder.forEach((index, position) => {
    serviceFeeByIndex[index] = serviceShares.value[position];
    fixedFeeByIndex[index] = fixedShares.value[position];
  });

  const byParticipant: Record<string, RoomParticipantMoney> = {};
  active.forEach((participant, index) => {
    byParticipant[participant.id] = {
      itemsCents: itemsCents[index],
      withFeeCents: itemsCents[index] + serviceFeeByIndex[index] + fixedFeeByIndex[index],
      serviceFeeCents: serviceFeeByIndex[index],
      fixedFeeCents: fixedFeeByIndex[index],
      lineCount: lineCounts[index],
    };
  });

  return {
    ok: true,
    value: {
      itemsSubtotalCents,
      claimedItemsCents: itemsSubtotalCents - unclaimedItemsCents,
      unclaimedItemsCents,
      unownedLineCount,
      totalCents,
      serviceFeeBasisPoints: room.serviceFeeBasisPoints,
      byParticipant,
      byItem,
    },
  };
}

/**
 * Line cents per participant when `shares` became the item's split: the line
 * keeps the active saved claims, with every participant in `shares` replaced
 * by its share ticks (0 drops the claim) and shares for unknown or removed
 * participants ignored. Only participants with ticks over 0 appear. An
 * unknown item previews as an empty map; an over-capacity split fails with
 * the same error the projection reports.
 */
export function previewItemSplitCents(
  room: AssignmentRoomSnapshot,
  itemId: string,
  shares: readonly AssignmentItemShare[],
): ValidationResult<ReadonlyMap<string, number>, ExpenseMoneyIssue> {
  const item = room.items.find((candidate) => candidate.id === itemId);
  if (!item) return { ok: true, value: new Map() };
  const ordinalById = new Map(
    room.participants
      .filter((participant) => !participant.removed)
      .map((participant) => [participant.id, participant.ordinal]),
  );
  const shareTicks = new Map(
    shares.map((share) => [share.participantId, share.ticks]),
  );
  const lineClaims: LineClaim[] = room.claims.flatMap((claim) => {
    const claimOrdinal = ordinalById.get(claim.participantId);
    if (claim.itemId !== itemId || claimOrdinal === undefined) return [];
    return [
      {
        participantId: claim.participantId,
        ordinal: claimOrdinal,
        ticks: shareTicks.get(claim.participantId) ?? claim.ticks,
      },
    ];
  });
  for (const [participantId, ticks] of shareTicks) {
    const ordinal = ordinalById.get(participantId);
    if (
      ticks > 0 &&
      ordinal !== undefined &&
      !lineClaims.some((claim) => claim.participantId === participantId)
    ) {
      lineClaims.push({ participantId, ordinal, ticks });
    }
  }
  const claimed = lineClaims.filter((claim) => claim.ticks > 0);
  const line = allocateLine(item, claimed);
  if (!line.ok) return line;
  const value = new Map<string, number>();
  for (const claim of claimed) {
    value.set(claim.participantId, line.value.owned.get(claim.participantId) ?? 0);
  }
  return { ok: true, value };
}

function findClaim(
  money: RoomMoneyProjection,
  itemId: string,
  participantId: string,
): RoomItemMoney["claims"][number] | undefined {
  return money.byItem[itemId].claims.find((claim) => claim.participantId === participantId);
}

function shareMemberIds(room: AssignmentRoomSnapshot, itemId: string, joinerId: string): string[] {
  const memberIds = new Set(
    room.claims.filter((claim) => claim.itemId === itemId).map((claim) => claim.participantId),
  );
  memberIds.add(joinerId);
  return room.participants
    .filter((participant) => !participant.removed && memberIds.has(participant.id))
    .sort((a, b) => a.ordinal - b.ordinal)
    .map((participant) => participant.id);
}

function peopleLabel(count: number): string {
  return count === 1 ? "1 pessoa" : `${count} pessoas`;
}

function serviceFeeLabel(basisPoints: number): string {
  return `Taxa de serviço (${formatServiceFeeBasisPoints(basisPoints)})`;
}

/** What the participant would pay for the item after entering it. */
export function previewShareJoinCents(
  room: AssignmentRoomSnapshot,
  itemId: string,
  participantId: string,
): ValidationResult<number, ExpenseMoneyIssue> {
  const item = room.items.find((candidate) => candidate.id === itemId);
  const participant = room.participants.find(
    (candidate) => candidate.id === participantId && !candidate.removed,
  );
  if (!item || !participant) return { ok: true, value: 0 };
  const isMember = room.claims.some(
    (claim) => claim.itemId === itemId && claim.participantId === participantId,
  );
  if (isMember) {
    const projection = projectAssignmentRoomMoney(room);
    if (!projection.ok) return projection;
    const claim = findClaim(projection.value, itemId, participantId);
    return { ok: true, value: claim?.amountCents ?? 0 };
  }
  const shares = splitTicksEvenly(capacityTicks(item), shareMemberIds(room, itemId, participantId));
  const split = previewItemSplitCents(room, itemId, shares);
  if (!split.ok) return split;
  return { ok: true, value: split.value.get(participantId) ?? 0 };
}

/** Operands behind one participant's amount on one item. */
export function explainItemAmount(
  room: AssignmentRoomSnapshot,
  itemId: string,
  participantId: string,
  money?: RoomMoneyProjection,
): ValidationResult<AmountExplanation, ExpenseMoneyIssue> {
  const item = room.items.find((candidate) => candidate.id === itemId);
  const participant = room.participants.find(
    (candidate) => candidate.id === participantId && !candidate.removed,
  );
  if (!item || !participant) return { ok: true, value: { operands: [], resultCents: 0 } };
  const projectedClaim = money && findClaim(money, itemId, participantId);
  if (item.splitMode === "shared") {
    const join = projectedClaim
      ? { ok: true as const, value: projectedClaim.amountCents }
      : previewShareJoinCents(room, itemId, participantId);
    if (!join.ok) return join;
    const people = shareMemberIds(room, itemId, participantId);
    return {
      ok: true,
      value: {
        operands: [
          { op: "start", label: item.description, cents: item.totalPriceCents },
          { op: "divide", label: peopleLabel(people.length), people },
        ],
        resultCents: join.value,
      },
    };
  }
  let claim = projectedClaim;
  if (!money) {
    const projected = projectAssignmentRoomMoney(room);
    if (!projected.ok) return projected;
    claim = findClaim(projected.value, itemId, participantId);
  }
  if (claim === undefined) return { ok: true, value: { operands: [], resultCents: 0 } };
  const claimIsShareOfLine = item.quantityMilliunits < MULTI_UNIT_MILLIUNITS;
  const start: AmountOperand = claimIsShareOfLine
    ? { op: "start", label: item.description, cents: item.totalPriceCents }
    : { op: "start", label: item.description, cents: item.unitPriceCents };
  return {
    ok: true,
    value: {
      operands: [
        start,
        {
          op: "multiply",
          label: claimIsShareOfLine
            ? claimQuantityLabel(item.quantityMilliunits, claim.ticks)
            : `${formatRoomTicks(claim.ticks)} ${claim.ticks > TICKS_PER_UNIT ? "unidades" : "unidade"}`,
        },
      ],
      resultCents: claim.amountCents,
    },
  };
}

/** Which active participants' cents on one item went up, went down, or stayed put between two snapshots. */
export function compareItemAmounts(
  before: AssignmentRoomSnapshot,
  after: AssignmentRoomSnapshot,
  itemId: string,
): ValidationResult<{ more: string[]; less: string[]; same: string[] }, ExpenseMoneyIssue> {
  const previous = projectAssignmentRoomMoney(before);
  if (!previous.ok) return previous;
  const next = projectAssignmentRoomMoney(after);
  if (!next.ok) return next;
  const more: string[] = [];
  const less: string[] = [];
  const same: string[] = [];
  const participants = after.participants
    .filter((participant) => !participant.removed)
    .sort((a, b) => a.ordinal - b.ordinal);
  for (const participant of participants) {
    const beforeCents = findClaim(previous.value, itemId, participant.id)?.amountCents ?? 0;
    const afterCents = findClaim(next.value, itemId, participant.id)?.amountCents ?? 0;
    if (beforeCents === 0 && afterCents === 0) continue;
    if (afterCents > beforeCents) more.push(participant.id);
    else if (afterCents < beforeCents) less.push(participant.id);
    else same.push(participant.id);
  }
  return { ok: true, value: { more, less, same } };
}

/** Operands behind a participant's running total: items, service fee, fixed fee. */
export function explainParticipantTotal(
  room: AssignmentRoomSnapshot,
  participantId: string,
  moneyProjection?: RoomMoneyProjection,
): ValidationResult<AmountExplanation, ExpenseMoneyIssue> {
  const participant = room.participants.find(
    (candidate) => candidate.id === participantId && !candidate.removed,
  );
  if (!participant) return { ok: true, value: { operands: [], resultCents: 0 } };
  const projection = moneyProjection
    ? { ok: true as const, value: moneyProjection }
    : projectAssignmentRoomMoney(room);
  if (!projection.ok) return projection;
  const money = projection.value.byParticipant[participantId];
  const operands: AmountOperand[] = [{ op: "start", label: "Seus itens", cents: money.itemsCents }];
  if (money.serviceFeeCents > 0) {
    operands.push({
      op: "add",
      label: serviceFeeLabel(projection.value.serviceFeeBasisPoints),
      cents: money.serviceFeeCents,
    });
  }
  if (money.fixedFeeCents > 0) {
    operands.push({ op: "add", label: "Taxas fixas", cents: money.fixedFeeCents });
  }
  return { ok: true, value: { operands, resultCents: money.withFeeCents } };
}

/** Per-person amount of dividing the leftovers of the given items equally, service fee included. */
export function previewLeftoverSplit(
  room: AssignmentRoomSnapshot,
  itemIds: readonly string[],
  participantIds: readonly string[],
): ValidationResult<{ perPersonCents: number; explanation: AmountExplanation }, ExpenseMoneyIssue> {
  const before = projectAssignmentRoomMoney(room);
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
  const claims: AssignmentRoomClaim[] = [...room.claims];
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
  const after = projectAssignmentRoomMoney({ ...room, claims });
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
  item: AssignmentRoomItem;
  capacityTicks: number;
  leftoverTicks: number;
}

function ticksHeld(room: AssignmentRoomSnapshot, itemId: string, participantId: string): number {
  return room.claims
    .filter((claim) => claim.itemId === itemId && claim.participantId === participantId)
    .reduce((sum, claim) => sum + claim.ticks, 0);
}

/** Items with capacity no active participant holds, in ordinal order, with the ticks still free. */
export function roomLeftoverItems(room: AssignmentRoomSnapshot): RoomLeftoverItem[] {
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
  before: AssignmentRoomSnapshot,
  after: AssignmentRoomSnapshot,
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
