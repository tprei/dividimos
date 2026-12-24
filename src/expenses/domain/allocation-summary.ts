import type { ExpenseCents, SignedExpenseCents } from "@/shared/kernel/cents";
import { brandExpenseCents, brandSignedExpenseCents } from "@/shared/kernel/cents";
import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import type { ValidationResult } from "@/shared/kernel/result";
import type { PersistableDraftExpenseMoney } from "@/expenses/domain/expense-money";
import { deepFreeze } from "@/shared/kernel/deep-freeze";
import { matchAllocationPeople } from "./allocation-people";
import { bigSum } from "./allocation-totals";
import { summarizeItemAssignments } from "./item-assignment-summary";

export type ParticipantOrderEntry = Readonly<
  | { kind: "user"; userId: string }
  | { kind: "guest"; guestLocalId: string }
>;

export type CanonicalShareRow = Readonly<{
  userId: string;
  shareAmountCents: ExpenseCents;
}>;

export type CanonicalGuestShareRow = Readonly<{
  guestLocalId: string;
  shareAmountCents: ExpenseCents;
}>;

export type CanonicalPayerRow = Readonly<{
  userId: string;
  amountCents: ExpenseCents;
}>;

/**
 * One item-level assignment of an expense item to a consumer participant.
 * `amountCents` is the portion of that item's `totalPriceCents` consumed.
 */
export type CanonicalItemAssignment = Readonly<{
  itemId: string;
  participant: ParticipantOrderEntry;
  amountCents: ExpenseCents;
}>;

/** Per-person breakdown of item subtotal, fees, and grand total. */
export type PerPersonExpenseBreakdown = Readonly<{
  participant: ParticipantOrderEntry;
  itemSubtotalCents: ExpenseCents;
  serviceFeeCents: ExpenseCents;
  fixedFeesCents: ExpenseCents;
  totalAmountCents: ExpenseCents;
}>;

/**
 * Item-assignment envelope. `aggregate_only` defers to the authoritative share
 * rows (a rehydrated graph); `detailed` supplies per-item consumer assignments
 * that must reconcile to each identity's share row.
 */
export type ExpenseItemAssignmentInput =
  | Readonly<{ kind: "aggregate_only" }>
  | Readonly<{
      kind: "detailed";
      itemIds: readonly string[];
      rows: readonly CanonicalItemAssignment[];
    }>;

/**
 * Allocation-summary issue. Extends the money issue set with allocation
 * identity/order defects, detailed item-assignment defects, the per-person
 * share reconciliation failure, and a payer who has no share row.
 */
export type ExpenseAllocationIssue =
  | ExpenseMoneyIssue
  | Readonly<{
      code: "invalid_allocation_identity";
      path: readonly (string | number)[];
      reason: "participant_order" | "share" | "guest_share" | "payer";
    }>
  | Readonly<{
      code: "invalid_item_assignment";
      path: readonly (string | number)[];
      reason:
        | "item_ids"
        | "unknown_item"
        | "participant_identity"
        | "duplicate_pair"
        | "nonpositive_amount"
        | "item_overallocated";
    }>
  | Readonly<{ code: "item_assignment_share_mismatch"; participantIndex: number }>
  | Readonly<{ code: "ineligible_payer"; payerIndex: number }>
  | Readonly<{ code: "duplicate_payer"; payerIndex: number }>;

/** Recursively immutable canonical allocation summary. */
export type ExpenseAllocationSummary = Readonly<{
  participantOrder: readonly ParticipantOrderEntry[];
  shareRows: readonly CanonicalShareRow[];
  guestShareRows: readonly CanonicalGuestShareRow[];
  payerRows: readonly CanonicalPayerRow[];
  userShareTotalCents: ExpenseCents;
  guestShareTotalCents: ExpenseCents;
  shareTotalCents: ExpenseCents;
  payerTotalCents: ExpenseCents;
  shareDeltaCents: SignedExpenseCents;
  payerDeltaCents: SignedExpenseCents;
  shareState: "exact" | "underallocated" | "overallocated";
  payerState: "exact" | "underallocated" | "overallocated";
  completeness: "complete" | "incomplete" | "invalid";
  itemAssignmentState:
    | Readonly<{ kind: "aggregate_only" }>
    | Readonly<{
        kind: "detailed";
        rows: readonly PerPersonExpenseBreakdown[];
        unassignedItemCents: ExpenseCents;
      }>;
}>;

export type ExpenseAllocationInput = Readonly<{
  money: PersistableDraftExpenseMoney;
  participantOrder: readonly ParticipantOrderEntry[];
  shares: readonly CanonicalShareRow[];
  guestShares: readonly CanonicalGuestShareRow[];
  payers: readonly CanonicalPayerRow[];
  itemAssignments: ExpenseItemAssignmentInput;
}>;

type AllocationTotals = Readonly<{ userShares: bigint; guestShares: bigint; shares: bigint; payers: bigint }>;

const MAX_SAFE_CENTS_BIG = BigInt(Number.MAX_SAFE_INTEGER);

function totalsOf(input: ExpenseAllocationInput): ValidationResult<AllocationTotals, ExpenseAllocationIssue> {
  const userShares = bigSum(input.shares.map((row) => row.shareAmountCents));
  const guestShares = bigSum(input.guestShares.map((row) => row.shareAmountCents));
  const payers = bigSum(input.payers.map((row) => row.amountCents));
  const shares = userShares + guestShares;
  const bounds = [
    [userShares, "user_share_total"],
    [guestShares, "guest_share_total"],
    [shares, "user_share_total"],
    [payers, "payer_total"],
  ] as const;
  for (const [total, field] of bounds) {
    if (total > MAX_SAFE_CENTS_BIG) return { ok: false, issue: { code: "derived_amount_out_of_range", field } };
  }
  return { ok: true, value: { userShares, guestShares, shares, payers } };
}

function compareToTotal(allocated: bigint, total: bigint): ExpenseAllocationSummary["shareState"] {
  if (allocated === total) return "exact";
  return allocated < total ? "underallocated" : "overallocated";
}

function completenessOf(
  { shareState, payerState, itemAssignmentState }: Pick<
    ExpenseAllocationSummary,
    "shareState" | "payerState" | "itemAssignmentState"
  >,
  moneyIsComplete: boolean,
): ExpenseAllocationSummary["completeness"] {
  if (shareState === "overallocated" || payerState === "overallocated") return "invalid";
  const everyItemAssigned =
    itemAssignmentState.kind === "aggregate_only" || itemAssignmentState.unassignedItemCents === 0;
  return moneyIsComplete && shareState === "exact" && payerState === "exact" && everyItemAssigned
    ? "complete"
    : "incomplete";
}

/**
 * Checks and totals how an expense is divided, exact to the cent: every person
 * has one share, every payer has a share, and per-item assignments add up to
 * the same shares.
 */
export function summarizeExpenseAllocations(
  input: ExpenseAllocationInput,
): ValidationResult<ExpenseAllocationSummary, ExpenseAllocationIssue> {
  const people = matchAllocationPeople(input);
  if (!people.ok) return people;
  const totals = totalsOf(input);
  if (!totals.ok) return totals;
  const assignments = summarizeItemAssignments(input, people.value);
  if (!assignments.ok) return assignments;

  const { userShares, guestShares, shares, payers } = totals.value;
  const total = BigInt(input.money.totalAmountCents as number);
  const states = {
    shareState: compareToTotal(shares, total),
    payerState: compareToTotal(payers, total),
    itemAssignmentState: assignments.value,
  };
  const summary: ExpenseAllocationSummary = {
    participantOrder: input.participantOrder.map((entry) => ({ ...entry })),
    shareRows: input.shares.map(({ userId, shareAmountCents }) => ({ userId, shareAmountCents })),
    guestShareRows: input.guestShares.map(({ guestLocalId, shareAmountCents }) => ({ guestLocalId, shareAmountCents })),
    payerRows: input.payers.map(({ userId, amountCents }) => ({ userId, amountCents })),
    userShareTotalCents: brandExpenseCents(Number(userShares)),
    guestShareTotalCents: brandExpenseCents(Number(guestShares)),
    shareTotalCents: brandExpenseCents(Number(shares)),
    payerTotalCents: brandExpenseCents(Number(payers)),
    shareDeltaCents: brandSignedExpenseCents(Number(shares - total)),
    payerDeltaCents: brandSignedExpenseCents(Number(payers - total)),
    ...states,
    completeness: completenessOf(states, input.money.outcome === "complete"),
  };
  deepFreeze(summary);
  return { ok: true, value: summary };
}
