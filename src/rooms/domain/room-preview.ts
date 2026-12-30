import { allocateAssignmentItemCents } from "./allocate-item-cents";
import { ROOM_TICKS_PER_MILLIUNIT } from "./claim-ticks";
import { formatUnitCount, TICKS_PER_UNIT } from "@/rooms/domain/claim-quantity";
import { isEvenSplit, shareToPercent } from "@/rooms/domain/claims";
import { allocateByWeights, allocateEvenly } from "@/shared/kernel/allocation";
import { parseDiscountCents } from "@/shared/kernel/discount";
import { computeServiceFeeCents, formatServiceFeeBasisPoints } from "@/shared/kernel/service-fee";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { type ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import { type ValidationResult } from "@/shared/kernel/result";
import type { RoomItem, RoomSnapshot } from "@/rooms/domain/room";
import type { AmountExplanation, AmountOperand } from "@/expenses/domain/amount-explanation";
import { lineItems, roomLines, type RoomLine } from "@/rooms/domain/room-lines";

interface RoomParticipantMoney {
  itemsCents: number;
  withFeeCents: number;
  serviceFeeCents: number;
  fixedFeeCents: number;
  discountCents: number;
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

interface LineClaim {
  participantId: string;
  ordinal: number;
  ticks: number;
}

// Sorts after every real participant, so real claims keep the same
// largest-remainder order the final division gives them.
const UNCLAIMED_ORDINAL = Number.MAX_SAFE_INTEGER;
const UNCLAIMED_ID = "\u0000unclaimed";

export function capacityTicks(item: RoomItem): number {
  return item.quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT;
}

/**
 * Splits one line's cents over its claims plus a virtual claim holding the
 * unowned remainder, so a partial claim owns only its share of the line.
 */
function allocateLine(
  item: RoomItem,
  claims: readonly LineClaim[],
  centsBefore: number,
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
  const allocated = allocateAssignmentItemCents(item.totalPriceCents, weighted, centsBefore);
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
export function projectRoomMoney(
  room: RoomSnapshot,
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
    const line = allocateLine(item, lineClaims, itemsSubtotalCents);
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
  const discount = parseDiscountCents(room.discountCents, itemsSubtotalCents);
  if (!discount.ok) return discount;
  const totalCents = itemsSubtotalCents + serviceFee.value + room.fixedFeeCents - discount.value;
  if (totalCents > (MAX_EXPENSE_CENTS as number)) {
    return { ok: false, issue: { code: "derived_amount_out_of_range", field: "grand_total" } };
  }
  // The unowned bucket carries its weighted slice of the service fee and of the
  // discount (they will land on whoever takes those items) and none of the
  // per-person fixed fee.
  // Fee remainder cents follow canonicalRoomPayload's users-first order, so the board matches what finalize records.
  const feeOrder = active
    .map((participant, index) => ({ index, guest: participant.isGuest ? 1 : 0 }))
    .sort((a, b) => a.guest - b.guest || a.index - b.index)
    .map(({ index }) => index);
  const consumed = [...feeOrder.map((index) => itemsCents[index]), unclaimedItemsCents];
  const serviceShares = allocateByWeights(serviceFee.value, consumed);
  if (!serviceShares.ok) return serviceShares;
  const discountShares = allocateByWeights(discount.value, consumed);
  if (!discountShares.ok) return discountShares;
  const fixedShares = allocateEvenly(room.fixedFeeCents, active.length);
  if (!fixedShares.ok) return fixedShares;
  const serviceFeeByIndex = active.map(() => 0);
  const fixedFeeByIndex = active.map(() => 0);
  const discountByIndex = active.map(() => 0);
  feeOrder.forEach((index, position) => {
    serviceFeeByIndex[index] = serviceShares.value[position];
    fixedFeeByIndex[index] = fixedShares.value[position];
    discountByIndex[index] = discountShares.value[position];
  });

  const byParticipant: Record<string, RoomParticipantMoney> = {};
  active.forEach((participant, index) => {
    byParticipant[participant.id] = {
      itemsCents: itemsCents[index],
      withFeeCents: itemsCents[index] + serviceFeeByIndex[index] + fixedFeeByIndex[index] - discountByIndex[index],
      serviceFeeCents: serviceFeeByIndex[index],
      fixedFeeCents: fixedFeeByIndex[index],
      discountCents: discountByIndex[index],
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

function findClaim(
  money: RoomMoneyProjection,
  itemId: string,
  participantId: string,
): RoomItemMoney["claims"][number] | undefined {
  return money.byItem[itemId].claims.find((claim) => claim.participantId === participantId);
}

function serviceFeeLabel(basisPoints: number): string {
  return `Taxa de serviço (${formatServiceFeeBasisPoints(basisPoints)})`;
}

function lineOperand(
  line: RoomLine,
  participantId: string,
  money: RoomMoneyProjection,
): { label: string; cents: number } | null {
  const items = lineItems(line);
  let ticks = 0;
  let cents = 0;
  for (const item of items) {
    const claim = findClaim(money, item.id, participantId);
    ticks += claim?.ticks ?? 0;
    cents += claim?.amountCents ?? 0;
  }
  if (ticks === 0) return null;
  const [item] = items;
  if (line.kind !== "single") {
    const units = ticks === TICKS_PER_UNIT ? "" : `${formatUnitCount(ticks)} × `;
    return { label: `${units}${item.description}`, cents };
  }
  const capacity = capacityTicks(item);
  if (ticks === capacity) return { label: item.description, cents };
  const holders = money.byItem[item.id].claims.filter((claim) => claim.ticks > 0);
  const label =
    holders.length > 1 && isEvenSplit(capacity, holders)
      ? `${item.description} por ${holders.length}`
      : `${shareToPercent(capacity, ticks)}% de ${item.description}`;
  return { label, cents };
}

/** Operands behind a participant's running total: one per line, then the fees and the discount. */
export function explainParticipantTotal(
  room: RoomSnapshot,
  participantId: string,
  money: RoomMoneyProjection,
): AmountExplanation {
  if (!(participantId in money.byParticipant)) return { operands: [], resultCents: 0 };
  const person = money.byParticipant[participantId];
  const rows = roomLines(room.items).flatMap((line) => {
    const row = lineOperand(line, participantId, money);
    return row ? [row] : [];
  });
  if (person.serviceFeeCents > 0) {
    rows.push({ label: serviceFeeLabel(money.serviceFeeBasisPoints), cents: person.serviceFeeCents });
  }
  if (person.fixedFeeCents > 0) rows.push({ label: "Taxas fixas", cents: person.fixedFeeCents });
  const operands = rows.map((row, index): AmountOperand => ({ op: index === 0 ? "start" : "add", ...row }));
  if (person.discountCents > 0) operands.push({ op: "subtract", label: "Desconto", cents: person.discountCents });
  return { operands, resultCents: person.withFeeCents };
}
