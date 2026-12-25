import { allocateByWeights } from "@/shared/kernel/allocation";
import { brandExpenseCents, ZERO_EXPENSE_CENTS, type ExpenseCents } from "@/shared/kernel/cents";
import { fixedFeeParts } from "@/shared/kernel/fixed-fee";
import type { ValidationResult } from "@/shared/kernel/result";
import { participantKeyOf, type AllocationPeople } from "./allocation-people";
import type {
  ExpenseAllocationInput,
  ExpenseAllocationIssue,
  ExpenseAllocationSummary,
  ExpenseItemAssignmentInput,
  PerPersonExpenseBreakdown,
} from "./allocation-summary";

type Money = ExpenseAllocationInput["money"];
type DetailedAssignments = Extract<ExpenseItemAssignmentInput, { kind: "detailed" }>;
type AssignmentReason = Extract<ExpenseAllocationIssue, { code: "invalid_item_assignment" }>["reason"];
type Consumption = { centsByItem: bigint[]; centsByPerson: bigint[] };

const ZERO = BigInt(0);
const MAX_SAFE_CENTS_BIG = BigInt(Number.MAX_SAFE_INTEGER);

function assignmentIssue(path: readonly (string | number)[], reason: AssignmentReason) {
  return { ok: false, issue: { code: "invalid_item_assignment", path, reason } } as const;
}

function outOfRange(field: "subtotal" | "grand_total") {
  return { ok: false, issue: { code: "derived_amount_out_of_range", field } } as const;
}

/** One unique id per item, in the order of the items. */
function positionsOfItems(
  itemIds: readonly string[],
  itemCount: number,
): ValidationResult<ReadonlyMap<string, number>, ExpenseAllocationIssue> {
  if (itemIds.length !== itemCount) return assignmentIssue(["itemAssignments", "itemIds"], "item_ids");
  const positions = new Map<string, number>();
  for (const [index, id] of itemIds.entries()) {
    if (typeof id !== "string" || id.length === 0 || positions.has(id)) {
      return assignmentIssue(["itemAssignments", "itemIds", index], "item_ids");
    }
    positions.set(id, index);
  }
  return { ok: true, value: positions };
}

function consumptionOf(
  rows: DetailedAssignments["rows"],
  itemPositions: ReadonlyMap<string, number>,
  personPositions: ReadonlyMap<string, number>,
): ValidationResult<Consumption, ExpenseAllocationIssue> {
  const centsByItem = Array.from({ length: itemPositions.size }, () => ZERO);
  const centsByPerson = Array.from({ length: personPositions.size }, () => ZERO);
  const seenPairs = new Set<string>();
  for (const [index, { itemId, participant, amountCents }] of rows.entries()) {
    const path = ["itemAssignments", "rows", index];
    const item = itemPositions.get(itemId);
    if (item === undefined) return assignmentIssue(path, "unknown_item");
    const key = participantKeyOf(participant);
    const person = key === null ? undefined : personPositions.get(key);
    if (person === undefined) return assignmentIssue(path, "participant_identity");
    const pair = `${itemId}|${key}`;
    if (seenPairs.has(pair)) return assignmentIssue(path, "duplicate_pair");
    seenPairs.add(pair);
    if (typeof amountCents !== "number" || !Number.isFinite(amountCents) || amountCents <= 0) {
      return assignmentIssue(path, "nonpositive_amount");
    }
    centsByItem[item] += BigInt(amountCents);
    centsByPerson[person] += BigInt(amountCents);
  }
  return { ok: true, value: { centsByItem, centsByPerson } };
}

/** Checked item by item, so one cent too much on a line cannot hide behind another line that is short. */
function unassignedCentsOf(
  items: Money["items"],
  centsByItem: readonly bigint[],
): ValidationResult<ExpenseCents, ExpenseAllocationIssue> {
  let unassigned = ZERO;
  for (const [index, item] of items.entries()) {
    const left = BigInt(item.totalPriceCents as number) - centsByItem[index];
    if (left < ZERO) return assignmentIssue(["items", index], "item_overallocated");
    unassigned += left;
  }
  if (unassigned > MAX_SAFE_CENTS_BIG) return outOfRange("subtotal");
  return { ok: true, value: brandExpenseCents(Number(unassigned)) };
}

/** The service fee follows what each person consumed. The fixed fee follows who the shares charged it to. */
function feesPerPerson(
  money: Money,
  centsByPerson: readonly bigint[],
  { shareByPosition }: AllocationPeople,
): ValidationResult<{ service: readonly ExpenseCents[]; fixed: readonly ExpenseCents[] }, ExpenseAllocationIssue> {
  const none = centsByPerson.map(() => ZERO_EXPENSE_CENTS);
  const serviceFee = money.outcome === "complete" ? money.summary.serviceFeeCents : ZERO_EXPENSE_CENTS;
  const nothingConsumed = centsByPerson.every((cents) => cents === ZERO);
  const service =
    serviceFee === ZERO_EXPENSE_CENTS || nothingConsumed
      ? ({ ok: true, value: none } as const)
      : allocateByWeights(serviceFee, centsByPerson.map((cents) => brandExpenseCents(Number(cents))));
  if (!service.ok) return service;
  const fixed = fixedFeeParts(
    money.fixedFeesCents,
    centsByPerson.map((cents, index) => ({ hasItem: cents > ZERO, shareCents: shareByPosition.get(index) ?? 0 })),
  );
  if (!fixed.ok) return fixed;
  return { ok: true, value: { service: service.value, fixed: fixed.value } };
}

/** What each person consumed, plus their part of the fees, has to equal the share they were given. */
export function summarizeItemAssignments(
  { itemAssignments, money, participantOrder }: ExpenseAllocationInput,
  people: AllocationPeople,
): ValidationResult<ExpenseAllocationSummary["itemAssignmentState"], ExpenseAllocationIssue> {
  if (itemAssignments.kind === "aggregate_only") return { ok: true, value: { kind: "aggregate_only" } };

  const itemPositions = positionsOfItems(itemAssignments.itemIds, money.items.length);
  if (!itemPositions.ok) return itemPositions;
  const consumption = consumptionOf(itemAssignments.rows, itemPositions.value, people.positionByKey);
  if (!consumption.ok) return consumption;
  const { centsByItem, centsByPerson } = consumption.value;
  const unassigned = unassignedCentsOf(money.items, centsByItem);
  if (!unassigned.ok) return unassigned;
  const fees = feesPerPerson(money, centsByPerson, people);
  if (!fees.ok) return fees;

  const rows: PerPersonExpenseBreakdown[] = [];
  for (const [index, participant] of participantOrder.entries()) {
    const serviceFeeCents = fees.value.service[index];
    const fixedFeesCents = fees.value.fixed[index];
    const total = centsByPerson[index] + BigInt(serviceFeeCents as number) + BigInt(fixedFeesCents as number);
    if (total > MAX_SAFE_CENTS_BIG) return outOfRange("grand_total");
    const totalAmountCents = brandExpenseCents(Number(total));
    if (totalAmountCents !== people.shareByPosition.get(index)) {
      return { ok: false, issue: { code: "item_assignment_share_mismatch", participantIndex: index } };
    }
    rows.push({
      participant: { ...participant },
      itemSubtotalCents: brandExpenseCents(Number(centsByPerson[index])),
      serviceFeeCents,
      fixedFeesCents,
      totalAmountCents,
    });
  }
  return { ok: true, value: { kind: "detailed", rows, unassignedItemCents: unassigned.value } };
}
