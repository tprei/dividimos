import {
  ROOM_TICKS_PER_MILLIUNIT,
  allocateAssignmentItemCents,
} from "@/lib/assignment-room-money";
import { groupRoomLines } from "@/lib/assignment-room-items";
import {
  MAX_EXPENSE_CENTS,
  allocateByWeights,
  allocateEvenly,
  computeServiceFeeCents,
  formatServiceFeeBasisPoints,
  type ValidationResult,
} from "@/lib/expense-money";
import type {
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
): ValidationResult<{ remainingTicks: number; owned: Map<string, number>; unclaimedCents: number }> {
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
): ValidationResult<RoomMoneyProjection> {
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
): ValidationResult<ReadonlyMap<string, number>> {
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

function serviceFeeLabel(basisPoints: number): string {
  return `Taxa de serviço (${formatServiceFeeBasisPoints(basisPoints)})`;
}

/** Operands behind a participant's running total: items, service fee, fixed fee. */
export function explainParticipantTotal(
  room: AssignmentRoomSnapshot,
  participantId: string,
  moneyProjection?: RoomMoneyProjection,
): ValidationResult<AmountExplanation> {
  const participant = room.participants.find(
    (candidate) => candidate.id === participantId && !candidate.removed,
  );
  if (!participant) return { ok: true, value: { operands: [], resultCents: 0 } };
  const projection = moneyProjection
    ? { ok: true as const, value: moneyProjection }
    : projectAssignmentRoomMoney(room);
  if (!projection.ok) return projection;
  const money = projection.value.byParticipant[participantId];
  const lines: AmountOperand[] = groupRoomLines(room.items).flatMap((line) => {
    let cents = 0;
    let sharers = 0;
    for (const item of line) {
      const claims = projection.value.byItem[item.id].claims;
      const own = claims.find((claim) => claim.participantId === participantId);
      if (!own) continue;
      cents += own.amountCents;
      if (item.splitMode === "shared") sharers = Math.max(sharers, claims.length);
    }
    if (cents === 0) return [];
    const label = sharers > 1 && line.length === 1 ? `${line[0].description} por ${sharers}` : line[0].description;
    return [{ op: "add" as const, label, cents }];
  });
  const operands: AmountOperand[] = lines.length === 0
    ? [{ op: "start", label: "Seus itens", cents: money.itemsCents }]
    : [{ ...lines[0], op: "start" }, ...lines.slice(1)];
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

export interface RoomLeftoverItem {
  item: AssignmentRoomItem;
  capacityTicks: number;
  leftoverTicks: number;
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
