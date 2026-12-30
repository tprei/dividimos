import { MAX_EXPENSE_ITEMS } from "@/expenses/domain/expense-money";
import { fail, MAX_CLAIM_TICKS, ROOM_TICKS_PER_MILLIUNIT } from "@/rooms/domain/claim-ticks";
import type { RoomItem, RoomParticipant, RoomSnapshot } from "@/rooms/domain/room";
import { parseExpenseCents } from "@/shared/kernel/cents";
import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import {
  computeExpenseLineTotalCents,
  MAX_EXPENSE_QUANTITY_MILLIUNITS,
  type ExpenseQuantity,
  type QuantityValidationIssue,
} from "@/shared/kernel/quantity";
import type { ValidationResult } from "@/shared/kernel/result";

export type OrderedClaim = { participantId: string; ordinal: number; ticks: number };

/** A closed room whose people, items and claims were checked, in the order they are written to the expense. */
export type ClosedRoom = {
  participants: RoomParticipant[];
  items: RoomItem[];
  claimsByItemId: ReadonlyMap<string, OrderedClaim[]>;
};

type Ordered = { id: string; ordinal: number };

function firstInvalidOrder(rows: readonly Ordered[]): number {
  const ids = new Set<string>();
  const ordinals = new Set<number>();
  return rows.findIndex(({ id, ordinal }) => {
    if (id.length === 0 || ids.has(id)) return true;
    if (!Number.isSafeInteger(ordinal) || ordinal < 0 || ordinals.has(ordinal)) return true;
    ids.add(id);
    ordinals.add(ordinal);
    return false;
  });
}

function byOrdinal(a: Ordered, b: Ordered): number {
  return a.ordinal - b.ordinal;
}

function claimsByItem(room: RoomSnapshot): ValidationResult<Map<string, OrderedClaim[]>, ExpenseMoneyIssue> {
  const participantById = new Map(room.participants.map((participant) => [participant.id, participant]));
  const claims = new Map<string, OrderedClaim[]>(room.items.map((item) => [item.id, []]));
  for (const [index, { itemId, participantId, ticks }] of room.claims.entries()) {
    const participant = participantById.get(participantId);
    if (!participant) return fail({ code: "invalid_cents", path: ["claims", index, "participantId"] });
    if (participant.removed) continue;
    if (!Number.isSafeInteger(ticks) || ticks < 0)
      return fail({ code: "invalid_cents", path: ["claims", index, "ticks"] });
    if (ticks > MAX_CLAIM_TICKS) return fail({ code: "amount_out_of_range", path: ["claims", index, "ticks"] });
    const itemClaims = claims.get(itemId);
    if (!itemClaims) return fail({ code: "invalid_cents", path: ["claims", index, "itemId"] });
    itemClaims.push({ participantId, ordinal: participant.ordinal, ticks });
  }
  return { ok: true, value: claims };
}

export function readClosedRoom(room: RoomSnapshot): ValidationResult<ClosedRoom, ExpenseMoneyIssue> {
  if (room.items.length === 0 || room.items.length > (MAX_EXPENSE_ITEMS as number)) {
    return fail({ code: "invalid_item_collection", reason: "count" });
  }
  if (room.status !== "closed") return fail({ code: "incomplete_expense" });

  const invalidParticipant = firstInvalidOrder(room.participants);
  if (invalidParticipant !== -1) return fail({ code: "invalid_cents", path: ["participants", invalidParticipant] });
  const invalidOrder = firstInvalidOrder(room.items);
  const invalidRevision = room.items.findIndex(({ revision }) => !Number.isSafeInteger(revision) || revision < 0);
  const invalidItems = [invalidOrder, invalidRevision].filter((index) => index !== -1);
  if (invalidItems.length > 0) return fail({ code: "invalid_cents", path: ["items", Math.min(...invalidItems)] });

  const participants = room.participants.filter((participant) => !participant.removed).sort(byOrdinal);
  if (!participants.some(({ id }) => id === room.selfParticipantId)) {
    return fail({ code: "invalid_cents", path: ["selfParticipantId"] });
  }
  const claims = claimsByItem(room);
  if (!claims.ok) return claims;
  return {
    ok: true,
    value: { participants, items: [...room.items].sort(byOrdinal), claimsByItemId: claims.value },
  };
}

function quantityIssue(quantityMilliunits: number): QuantityValidationIssue | null {
  if (!Number.isFinite(quantityMilliunits)) return { code: "nonfinite" };
  if (!Number.isInteger(quantityMilliunits)) return { code: "invalid_format" };
  if (quantityMilliunits <= 0) return { code: "nonpositive" };
  return quantityMilliunits > MAX_EXPENSE_QUANTITY_MILLIUNITS ? { code: "out_of_range" } : null;
}

/** An item is ready when its line adds up and people claimed exactly all of it. */
export function itemIssue(
  item: RoomItem,
  itemIndex: number,
  claims: readonly OrderedClaim[],
): ExpenseMoneyIssue | null {
  const invalidQuantity = quantityIssue(item.quantityMilliunits);
  if (invalidQuantity) return { code: "invalid_quantity", itemIndex, issue: invalidQuantity };
  const unitPrice = parseExpenseCents(item.unitPriceCents, "positive");
  if (!unitPrice.ok) return { code: "invalid_item_cents", itemIndex, field: "unitPriceCents" };
  const lineTotal = parseExpenseCents(item.totalPriceCents, "positive");
  if (!lineTotal.ok) return { code: "invalid_item_cents", itemIndex, field: "totalPriceCents" };
  const computed = computeExpenseLineTotalCents(item.quantityMilliunits as ExpenseQuantity, unitPrice.value);
  if (!computed.ok) return { code: "invalid_quantity", itemIndex, issue: computed.issue };
  if (computed.value !== lineTotal.value) return { code: "line_total_mismatch", itemIndex };

  const capacity = BigInt(item.quantityMilliunits) * BigInt(ROOM_TICKS_PER_MILLIUNIT);
  const claimed = claims.reduce((sum, claim) => sum + BigInt(claim.ticks), BigInt(0));
  if (claimed < capacity) return { code: "incomplete_expense" };
  return claimed > capacity ? { code: "allocation_exceeds_total", kind: "combined_shares" } : null;
}
