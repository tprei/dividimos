import { validateActivationAllocationTotals } from "@/expenses/domain/allocation-totals";
import { allocateByWeights, allocateEvenly } from "@/shared/kernel/allocation";
import { parseDiscountCents } from "@/shared/kernel/discount";
import { computeServiceFeeCents, parseServiceFeeBasisPoints } from "@/shared/kernel/service-fee";
import {
  parseExpenseCents,
  MAX_EXPENSE_CENTS,
  brandExpenseCents,
  type ExpenseCents,
} from "@/shared/kernel/cents";
import { type ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import { type ValidationResult } from "@/shared/kernel/result";
import type { RoomItem, RoomParticipant, RoomSnapshot, RoomView } from "@/rooms/domain/room";
import type {
  ExpenseItemAssignmentPayload,
  ExpensePayerPayload,
  ExpensePayload,
  ParticipantRef,
} from "@/ledger/domain/expense-record";
import { fail } from "@/rooms/domain/claim-ticks";
import { allocateAssignmentItemCents } from "@/rooms/domain/allocate-item-cents";
import { itemIssue, readClosedRoom, type ClosedRoom } from "@/rooms/domain/closed-room";
import { mergeUnitLines } from "@/rooms/domain/room-lines";

type HostView = Extract<RoomView, { role: "host" }>;
type ConsumedItems = { itemAssignments: ExpenseItemAssignmentPayload[]; centsByPerson: number[] };
type RoomAmounts = {
  serviceFeeCents: ExpenseCents;
  fixedFeeCents: ExpenseCents;
  discountCents: ExpenseCents;
  grandTotalCents: number;
};
type RoomDivision = {
  payload: ExpensePayload;
  participants: RoomParticipant[];
  refByParticipantId: Map<string, ParticipantRef>;
  grandTotalCents: number;
};

const MAX_EXPENSE_CENTS_BIG = BigInt(MAX_EXPENSE_CENTS as number);

function consumeItems({ items, participants, claimsByItemId }: ClosedRoom): ValidationResult<ConsumedItems, ExpenseMoneyIssue> {
  const indexById = new Map(participants.map(({ id }, index) => [id, index]));
  const itemAssignments: ExpenseItemAssignmentPayload[] = [];
  const centsByPerson = participants.map(() => 0);
  let centsBefore = 0;
  for (const [itemIndex, item] of items.entries()) {
    const claims = claimsByItemId.get(item.id) ?? [];
    const issue = itemIssue(item, itemIndex, claims);
    if (issue) return fail(issue);
    const allocated = allocateAssignmentItemCents(item.totalPriceCents, claims, centsBefore);
    if (!allocated.ok) return allocated;
    centsBefore += item.totalPriceCents;
    for (const { participantId, amountCents } of allocated.value) {
      if (amountCents <= 0) continue;
      const participantIndex = indexById.get(participantId);
      if (participantIndex === undefined) {
        return fail({ code: "invalid_cents", path: ["itemAssignments", itemIndex, "participantIndex"] });
      }
      itemAssignments.push({ itemIndex, participantIndex, amountCents });
      centsByPerson[participantIndex] += amountCents;
    }
  }
  return { ok: true, value: { itemAssignments, centsByPerson } };
}

function roomAmounts(room: RoomSnapshot, items: readonly RoomItem[]): ValidationResult<RoomAmounts, ExpenseMoneyIssue> {
  const subtotal = items.reduce((sum, item) => sum + BigInt(item.totalPriceCents), BigInt(0));
  if (subtotal > MAX_EXPENSE_CENTS_BIG) return fail({ code: "derived_amount_out_of_range", field: "subtotal" });
  const rate = parseServiceFeeBasisPoints(room.serviceFeeBasisPoints);
  if (!rate.ok) return fail({ code: "invalid_service_fee", path: ["serviceFeeBasisPoints"] });
  const fixedFee = parseExpenseCents(room.fixedFeeCents, "allow");
  if (!fixedFee.ok) return centsIssue(fixedFee.issue.code, ["fixedFeeCents"]);
  const serviceFee = computeServiceFeeCents(Number(subtotal), rate.value);
  if (!serviceFee.ok) return serviceFee;
  const discount = parseDiscountCents(room.discountCents, Number(subtotal));
  if (!discount.ok) {
    if (discount.issue.code === "discount_exceeds_items") return discount;
    return centsIssue(discount.issue.code, ["discountCents"]);
  }

  const grandTotal = subtotal + BigInt(serviceFee.value) + BigInt(fixedFee.value) - BigInt(discount.value);
  if (grandTotal > MAX_EXPENSE_CENTS_BIG) return fail({ code: "derived_amount_out_of_range", field: "grand_total" });
  const shownTotal = parseExpenseCents(room.totalCents, "positive");
  if (!shownTotal.ok || shownTotal.value !== Number(grandTotal)) return fail({ code: "itemized_total_mismatch" });
  return {
    ok: true,
    value: {
      serviceFeeCents: serviceFee.value,
      fixedFeeCents: fixedFee.value,
      discountCents: discount.value,
      grandTotalCents: Number(grandTotal),
    },
  };
}

function centsIssue<T>(code: string, path: readonly (string | number)[]): ValidationResult<T, ExpenseMoneyIssue> {
  return fail(code === "invalid_cents" ? { code: "invalid_cents", path } : { code: "amount_out_of_range", path });
}

/**
 * Divides a closed room among the people still in it, in the order they
 * joined. The host stays in the list with a zero share when they consumed
 * nothing. Nobody is a payer yet.
 */
function divideRoom(view: HostView): ValidationResult<RoomDivision, ExpenseMoneyIssue> {
  const closed = readClosedRoom(view.room);
  if (!closed.ok) return closed;
  const { participants, items } = closed.value;
  const consumed = consumeItems(closed.value);
  if (!consumed.ok) return consumed;
  const { itemAssignments, centsByPerson } = consumed.value;
  const amounts = roomAmounts(view.room, items);
  if (!amounts.ok) return amounts;
  const { serviceFeeCents, fixedFeeCents, discountCents, grandTotalCents } = amounts.value;
  const serviceShares = allocateByWeights(serviceFeeCents, centsByPerson);
  if (!serviceShares.ok) return serviceShares;
  const fixedShares = allocateEvenly(fixedFeeCents, participants.length);
  if (!fixedShares.ok) return fixedShares;
  const discountShares = allocateByWeights(discountCents, centsByPerson);
  if (!discountShares.ok) return discountShares;

  const refByParticipantId = new Map(view.participantRefs.map((entry) => [entry.participantId, entry.ref]));
  const bill = mergeUnitLines(
    items.map(({ description, quantityMilliunits, unitPriceCents, totalPriceCents, icon }) => ({
      description,
      quantityMilliunits,
      unitPriceCents,
      totalPriceCents,
      icon,
    })),
    itemAssignments,
  );
  return {
    ok: true,
    value: {
      payload: {
        items: bill.items,
        participants: participants.map(
          ({ id, displayName }) => refByParticipantId.get(id) ?? { kind: "guest", guestId: null, displayName },
        ),
        shares: centsByPerson.map(
          (cents, index) => cents + serviceShares.value[index] + fixedShares.value[index] - discountShares.value[index],
        ),
        payers: [],
        itemAssignments: bill.itemAssignments,
        splitMethod: null,
      },
      participants,
      refByParticipantId,
      grandTotalCents,
    },
  };
}

/** How the room divides, before anyone is marked as having paid. */
export function buildAssignmentDivision(view: HostView): ValidationResult<ExpensePayload, ExpenseMoneyIssue> {
  const division = divideRoom(view);
  return division.ok ? { ok: true, value: division.value.payload } : division;
}

function readPayers(
  payers: readonly ExpensePayerPayload[],
  { participants, refByParticipantId }: RoomDivision,
): ValidationResult<{ participantIndex: number; amountCents: ExpenseCents }[], ExpenseMoneyIssue> {
  const rows: { participantIndex: number; amountCents: ExpenseCents }[] = [];
  for (const [index, { amountCents, participantIndex }] of payers.entries()) {
    const amount = parseExpenseCents(amountCents, "positive");
    if (!amount.ok) return centsIssue(amount.issue.code, ["payers", index, "amountCents"]);
    const participant = participants.at(participantIndex);
    const repeated = rows.some((row) => row.participantIndex === participantIndex);
    const ref = participant && refByParticipantId.get(participant.id);
    if (
      !Number.isInteger(participantIndex) ||
      participantIndex < 0 ||
      repeated ||
      !participant ||
      participant.isGuest ||
      ref?.kind !== "user" ||
      ref.userId.length === 0
    ) {
      return fail({ code: "invalid_cents", path: ["payers", index, "participantIndex"] });
    }
    rows.push({ participantIndex, amountCents: amount.value });
  }
  return { ok: true, value: rows };
}

/**
 * The expense a closed room becomes. Payers point at people by their position
 * in the division, have to be registered users, appear once, and add up to the
 * total exactly.
 */
export function buildAssignmentExpense(
  view: HostView,
  payers: readonly ExpensePayerPayload[],
): ValidationResult<ExpensePayload, ExpenseMoneyIssue> {
  const division = divideRoom(view);
  if (!division.ok) return division;
  const rows = readPayers(payers, division.value);
  if (!rows.ok) return rows;
  const { payload, grandTotalCents } = division.value;
  const totals = validateActivationAllocationTotals({
    totalAmountCents: brandExpenseCents(grandTotalCents),
    userShareCents: payload.shares.map((cents) => brandExpenseCents(cents)),
    guestShareCents: [],
    payerCents: rows.value.map((row) => row.amountCents),
  });
  if (!totals.ok) return totals;
  return { ok: true, value: { ...payload, payers: rows.value } };
}
