/**
 * Expense money domain: branded integer cents, basis points, graph revisions,
 * exact bigint arithmetic, deterministic allocators, and allocation bounds.
 *
 * This is the dependency-free core of issue #477. It knows the one product cap
 * (`MAX_EXPENSE_CENTS = 99_999_999`) and the one service-fee formula. It does
 * not know item quantity (issue #578 owns that) nor the persisted participant
 * map / allocation plan (issue #468 owns those).
 *
 * Rules (issue #477 part 2):
 * - Every cent value is a safe integer in minor units, refined from the
 *   domain-neutral `SafeMinorUnitCents` brands in `@/shared/kernel/cents`.
 * - No `Math.round`, `parseFloat`, unary coercion, or float division on money.
 *   Sums, fee products, and allocations use `bigint` and are range-checked
 *   before conversion back to `number`.
 * - The TypeScript target is ES2017, so `bigint` constants use `BigInt(...)`.
 */

import { JsonObject } from "@/shared/kernel/wire";
import type { ExpenseCents, ZeroExpenseCents } from "@/shared/kernel/cents";
import { parseExpenseCents, sumExpenseCents, ZERO_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { computeExpenseLineTotalCents, parseExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";
import type { ValidationResult } from "@/shared/kernel/result";
import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import { err } from "@/shared/kernel/money-issue";
import type { ServiceFeeBasisPoints, ZeroServiceFeeBasisPoints } from "@/shared/kernel/service-fee";
import {
  computeServiceFeeCents,
  parseServiceFeeBasisPoints,
  ZERO_SERVICE_FEE_BASIS_POINTS,
} from "@/shared/kernel/service-fee";
import { MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS } from "@/ledger/domain/expense-limits";

// ---------------------------------------------------------------------------
// Structural limits shared by every raw/canonical source decoder.
// ---------------------------------------------------------------------------

export const MAX_EXPENSE_ITEMS = 100 as const;
// ---------------------------------------------------------------------------
// Allocation bounds. Drafts may be incomplete but never overallocated;
// activation requires exact share and payer sums.
// ---------------------------------------------------------------------------

export type AllocationBoundsInput = Readonly<{
  totalAmountCents: ExpenseCents;
  userShareCents: readonly ExpenseCents[];
  guestShareCents: readonly ExpenseCents[];
  payerCents: readonly ExpenseCents[];
}>;

export function bigSum(values: readonly ExpenseCents[]): bigint {
  let acc = BigInt(0);
  for (const v of values) {
    acc += BigInt(v as number);
  }
  return acc;
}

/**
 * Activation allocation totals. User shares plus guest shares must equal the
 * total exactly, and the registered-user payer sum must equal the total
 * exactly. Equality is cent-exact; no one-cent tolerance.
 */
export function validateActivationAllocationTotals(
  input: AllocationBoundsInput,
): ValidationResult<true, ExpenseMoneyIssue> {
  const totalBig = BigInt(input.totalAmountCents as number);
  const userBig = bigSum(input.userShareCents);
  const guestBig = bigSum(input.guestShareCents);
  const payerBig = bigSum(input.payerCents);
  if (userBig + guestBig !== totalBig) {
    return err({ code: "share_total_mismatch" });
  }
  if (payerBig !== totalBig) {
    return err({ code: "payer_total_mismatch" });
  }
  return { ok: true, value: true };
}

// ---------------------------------------------------------------------------
// Issue #477 part 3: canonical expense-money value types and the
// mode-narrowed `validateExpenseMoney` validator. Structural decode happens
// before any arithmetic; every line total is delegated to
// `computeExpenseLineTotalCents`, every fee to `computeServiceFeeCents`, and
// every sum to `sumExpenseCents`. No `Math.round`/`parseFloat`/float division;
// equality is cent-exact with no tolerance.
// ---------------------------------------------------------------------------

/** One reconciled itemized line. All cent fields are positive. */
export type NormalizedExpenseItem = Readonly<{
  description: string;
  quantity: ExpenseQuantity;
  unitPriceCents: ExpenseCents;
  totalPriceCents: ExpenseCents;
}>;

/** Reconciled money summary. `totalAmountCents` is the exact grand total. */
export type ExpenseMoneySummary = Readonly<{
  itemsSubtotalCents: ExpenseCents;
  serviceFeeCents: ExpenseCents;
  fixedFeesCents: ExpenseCents;
  totalAmountCents: ExpenseCents;
}>;

/** Structural fields shared by every parsed expense. */
export type ExpenseMoneyBase = Readonly<{
  expenseType: "single_amount" | "itemized";
  serviceFeeBasisPoints: ServiceFeeBasisPoints;
  fixedFeesCents: ExpenseCents;
  items: readonly NormalizedExpenseItem[];
}>;

/** A fully reconciled expense with a positive grand total and summary. */
export type CompleteExpenseMoney = ExpenseMoneyBase &
  Readonly<{
    outcome: "complete";
    totalAmountCents: ExpenseCents;
    summary: ExpenseMoneySummary;
  }>;

/** Shared "no amount, no items, no fixed fee" branch for the empty outcomes. */
type ExpenseMoneyEmptyBranch =
  | Readonly<{
      expenseType: "single_amount";
      serviceFeeBasisPoints: ZeroServiceFeeBasisPoints;
    }>
  | Readonly<{
      expenseType: "itemized";
      serviceFeeBasisPoints: ServiceFeeBasisPoints;
    }>;

/**
 * Source parse where no amount was mentioned: zero total, no items, no fixed
 * fee. Only `source_parse` may yield this; an itemized edit-only value may
 * retain a nonzero service-fee rate (it has no monetary effect until items
 * exist).
 */
export type EditOnlyParsedExpenseMoney = Readonly<{
  outcome: "edit_only_amount_incomplete";
  sourceTotalAmountCents: ZeroExpenseCents;
  fixedFeesCents: ZeroExpenseCents;
  items: readonly [];
}> &
  ExpenseMoneyEmptyBranch;

/**
 * Persistable empty draft: zero total, no items, no fixed fee. A valid
 * service-fee rate may be retained on an itemized draft (no monetary effect).
 */
export type EmptyPersistableDraftMoney = Readonly<{
  outcome: "empty_draft";
  totalAmountCents: ZeroExpenseCents;
  fixedFeesCents: ZeroExpenseCents;
  items: readonly [];
}> &
  ExpenseMoneyEmptyBranch;

/** What `source_parse` may return: a complete expense or an edit-only stub. */
export type UntrustedParsedExpenseMoney =
  | CompleteExpenseMoney
  | EditOnlyParsedExpenseMoney;

/** What `draft` may return: a complete expense or an empty draft. */
export type PersistableDraftExpenseMoney =
  | CompleteExpenseMoney
  | EmptyPersistableDraftMoney;

/** Untrusted input envelope; every field is `unknown` until decoded. */
export type ExpenseMoneyInput = Readonly<{
  expenseType: unknown;
  totalAmountCents: unknown;
  serviceFeeBasisPoints: unknown;
  fixedFeesCents: unknown;
  items: unknown;
}>;

/** Validation mode; controls which outcomes are acceptable. */
export type ExpenseMoneyMode =
  | "source_parse"
  | "scan_review"
  | "draft";

const REQUIRED_ITEM_KEYS = [
  "description",
  "quantity",
  "unitPriceCents",
  "totalPriceCents",
] as const;

/**
 * Count Unicode code points without allocating a spread. A high surrogate
 * paired with a following code unit is one code point; a lone surrogate is one.
 */
export function countCodePoints(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; ) {
    const unit = text.charCodeAt(i);
    const paired = unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length;
    i += paired ? 2 : 1;
    count += 1;
  }
  return count;
}

/** Recursively freeze a parsed value (root, summary, items array, each item). */
export function deepFreeze(value: unknown): void {
  if (!(value instanceof Object) || Object.isFrozen(value)) return;
  Object.freeze(value);
  if (Array.isArray(value)) {
    const arr = value as readonly unknown[];
    for (let i = 0; i < arr.length; i += 1) {
      deepFreeze(arr[i]);
    }
  } else {
    const obj = value as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      deepFreeze(obj[key]);
    }
  }
}

/**
 * Decode one itemized line: exact key set, nonblank bounded description, valid
 * quantity, positive unit/total cents, and an exact line total delegated to
 * `computeExpenseLineTotalCents`. Returns the first structural or arithmetic
 * defect as an `ExpenseMoneyIssue`.
 */
function decodeItem(
  raw: unknown,
  itemIndex: number,
): ValidationResult<NormalizedExpenseItem, ExpenseMoneyIssue> {
  const parsed = JsonObject.safeParse(raw);
  if (!parsed.success) {
    return err({
      code: "invalid_item_structure",
      itemIndex,
      path: [],
      reason: "not_object",
    });
  }
  const obj = parsed.data;
  for (const key of REQUIRED_ITEM_KEYS) {
    if (!(key in obj)) {
      return err({
        code: "invalid_item_structure",
        itemIndex,
        path: [key],
        reason: "missing_key",
      });
    }
  }
  for (const key of Object.keys(obj)) {
    if (!(REQUIRED_ITEM_KEYS as readonly string[]).includes(key)) {
      return err({
        code: "invalid_item_structure",
        itemIndex,
        path: [key],
        reason: "unknown_key",
      });
    }
  }

  const description = obj.description;
  if (typeof description !== "string") {
    return err({
      code: "invalid_item_structure",
      itemIndex,
      path: ["description"],
      reason: "wrong_type",
    });
  }
  if (description.trim().length === 0) {
    return err({
      code: "invalid_item_structure",
      itemIndex,
      path: ["description"],
      reason: "blank_description",
    });
  }
  if (countCodePoints(description) > MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS) {
    return err({
      code: "invalid_item_structure",
      itemIndex,
      path: ["description"],
      reason: "description_bound",
    });
  }

  const quantityResult = parseExpenseQuantity(obj.quantity);
  if (!quantityResult.ok) {
    return err({ code: "invalid_quantity", itemIndex, issue: quantityResult.issue });
  }

  const unitResult = parseExpenseCents(obj.unitPriceCents, "positive");
  if (!unitResult.ok) {
    return err({ code: "invalid_item_cents", itemIndex, field: "unitPriceCents" });
  }

  const totalResult = parseExpenseCents(obj.totalPriceCents, "positive");
  if (!totalResult.ok) {
    return err({ code: "invalid_item_cents", itemIndex, field: "totalPriceCents" });
  }

  const lineTotal = computeExpenseLineTotalCents(
    quantityResult.value,
    unitResult.value,
  );
  if (!lineTotal.ok) {
    return err({
      code: "derived_amount_out_of_range",
      field: "line_total",
      itemIndex,
    });
  }
  if (lineTotal.value !== totalResult.value) {
    return err({ code: "line_total_mismatch", itemIndex });
  }

  return {
    ok: true,
    value: {
      description,
      quantity: quantityResult.value,
      unitPriceCents: unitResult.value,
      totalPriceCents: totalResult.value,
    },
  };
}

/** Internal decoded shape: a reconciled complete expense or an empty stub. */
type DecodedExpenseMoney =
  | Readonly<{ kind: "complete"; value: CompleteExpenseMoney }>
  | Readonly<{ kind: "empty"; empty: ExpenseMoneyEmptyBranch }>;

/**
 * Decode `input` independent of mode: structural fields first, then per-variant
 * arithmetic. Returns a complete expense, an empty stub (total 0, no items, no
 * fixed fee), or the first defect. The caller (`validateExpenseMoney`) maps the
 * empty stub to the mode-specific outcome.
 */
function decodeExpenseMoney(
  input: ExpenseMoneyInput,
): ValidationResult<DecodedExpenseMoney, ExpenseMoneyIssue> {
  if (input.expenseType !== "single_amount" && input.expenseType !== "itemized") {
    return err({ code: "invalid_expense_shape", reason: "expense_type" });
  }
  const expenseType = input.expenseType;

  const bpsResult = parseServiceFeeBasisPoints(input.serviceFeeBasisPoints);
  if (!bpsResult.ok) {
    return err({ code: "invalid_service_fee", path: ["serviceFeeBasisPoints"] });
  }

  const fixedResult = parseExpenseCents(input.fixedFeesCents, "allow");
  if (!fixedResult.ok) {
    return err({ code: "invalid_cents", path: ["fixedFeesCents"] });
  }
  const fixedFeesCents = fixedResult.value;

  const totalResult = parseExpenseCents(input.totalAmountCents, "allow");
  if (!totalResult.ok) {
    return err({ code: "invalid_cents", path: ["totalAmountCents"] });
  }
  const totalAmountCents = totalResult.value;

  if (!Array.isArray(input.items)) {
    return err({ code: "invalid_item_collection", reason: "not_array" });
  }
  if (input.items.length > MAX_EXPENSE_ITEMS) {
    return err({ code: "invalid_item_collection", reason: "count" });
  }
  const rawItems = input.items;

  if (expenseType === "single_amount") {
    // A single amount carries no items and no fees; the total is the whole
    // expense. Items win as the dominant shape defect, then any fee configured.
    if (rawItems.length !== 0) {
      return err({ code: "invalid_expense_shape", reason: "single_amount_items" });
    }
    if (bpsResult.value !== ZERO_SERVICE_FEE_BASIS_POINTS || fixedFeesCents !== ZERO_EXPENSE_CENTS) {
      return err({ code: "invalid_fee_configuration", reason: "single_amount_fee" });
    }
    if (totalAmountCents === ZERO_EXPENSE_CENTS) {
      return {
        ok: true,
        value: {
          kind: "empty",
          empty: {
            expenseType: "single_amount",
            serviceFeeBasisPoints: ZERO_SERVICE_FEE_BASIS_POINTS,
          },
        },
      };
    }
    const value: CompleteExpenseMoney = {
      outcome: "complete",
      expenseType: "single_amount",
      serviceFeeBasisPoints: bpsResult.value,
      fixedFeesCents: ZERO_EXPENSE_CENTS,
      items: [],
      totalAmountCents,
      summary: {
        itemsSubtotalCents: totalAmountCents,
        serviceFeeCents: ZERO_EXPENSE_CENTS,
        fixedFeesCents: ZERO_EXPENSE_CENTS,
        totalAmountCents,
      },
    };
    deepFreeze(value);
    return { ok: true, value: { kind: "complete", value } };
  }

  // itemized
  if (rawItems.length === 0) {
    if (totalAmountCents !== ZERO_EXPENSE_CENTS) {
      return err({
        code: "itemized_shape_mismatch",
        reason: "empty_items_positive_total",
      });
    }
    if (fixedFeesCents !== ZERO_EXPENSE_CENTS) {
      return err({
        code: "invalid_fee_configuration",
        reason: "fixed_fee_without_items",
      });
    }
    return {
      ok: true,
      value: {
        kind: "empty",
        empty: { expenseType: "itemized", serviceFeeBasisPoints: bpsResult.value },
      },
    };
  }

  const decodedItems: NormalizedExpenseItem[] = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const itemResult = decodeItem(rawItems[i], i);
    if (!itemResult.ok) {
      return itemResult;
    }
    decodedItems.push(itemResult.value);
  }

  // Nonempty itemized lines require a positive supplied total.
  if (totalAmountCents === ZERO_EXPENSE_CENTS) {
    return err({
      code: "itemized_shape_mismatch",
      reason: "nonempty_items_zero_total",
    });
  }

  const subtotalResult = sumExpenseCents(
    decodedItems.map((it) => it.totalPriceCents),
  );
  if (!subtotalResult.ok) {
    return err({ code: "derived_amount_out_of_range", field: "subtotal" });
  }
  const subtotal = subtotalResult.value;

  const feeResult = computeServiceFeeCents(subtotal, bpsResult.value);
  if (!feeResult.ok) {
    return feeResult;
  }
  const serviceFee = feeResult.value;

  const grandResult = sumExpenseCents([subtotal, serviceFee, fixedFeesCents]);
  if (!grandResult.ok) {
    return err({ code: "derived_amount_out_of_range", field: "grand_total" });
  }
  const grandTotal = grandResult.value;

  if (totalAmountCents !== grandTotal) {
    return err({ code: "itemized_total_mismatch" });
  }

  const value: CompleteExpenseMoney = {
    outcome: "complete",
    expenseType: "itemized",
    serviceFeeBasisPoints: bpsResult.value,
    fixedFeesCents,
    items: decodedItems,
    totalAmountCents: grandTotal,
    summary: {
      itemsSubtotalCents: subtotal,
      serviceFeeCents: serviceFee,
      fixedFeesCents,
      totalAmountCents: grandTotal,
    },
  };
  deepFreeze(value);
  return { ok: true, value: { kind: "complete", value } };
}

/**
 * Validate untrusted expense money for a given mode. Structural decode first,
 * then cent-exact arithmetic; success yields a new recursively frozen value.
 *
 * Mode exit contracts:
 * - `source_parse` → complete expense or the edit-only "amount not mentioned" stub.
 * - `scan_review` → complete expense only (empty/zero/missing total is a hard error).
 * - `draft` → complete expense or an empty draft.
 * - `activation` / `chat_confirmation` → complete positive expense only.
 */
export function validateExpenseMoney(
  input: ExpenseMoneyInput,
  mode: "source_parse",
): ValidationResult<UntrustedParsedExpenseMoney, ExpenseMoneyIssue>;
export function validateExpenseMoney(
  input: ExpenseMoneyInput,
  mode: "scan_review",
): ValidationResult<CompleteExpenseMoney, ExpenseMoneyIssue>;
export function validateExpenseMoney(
  input: ExpenseMoneyInput,
  mode: "draft",
): ValidationResult<PersistableDraftExpenseMoney, ExpenseMoneyIssue>;
// Catch-all overload: a union-typed mode yields the broad union so callers
// iterating modes typecheck. Literal modes still hit the narrower overloads.
export function validateExpenseMoney(
  input: ExpenseMoneyInput,
  mode: ExpenseMoneyMode,
): ValidationResult<
  CompleteExpenseMoney | EditOnlyParsedExpenseMoney | EmptyPersistableDraftMoney
, ExpenseMoneyIssue>;
export function validateExpenseMoney(
  input: ExpenseMoneyInput,
  mode: ExpenseMoneyMode,
): ValidationResult<
  CompleteExpenseMoney | EditOnlyParsedExpenseMoney | EmptyPersistableDraftMoney
, ExpenseMoneyIssue> {
  const decoded = decodeExpenseMoney(input);
  if (!decoded.ok) {
    return decoded;
  }
  const result = decoded.value;
  if (result.kind === "complete") {
    return { ok: true, value: result.value };
  }

  const empty = result.empty;
  if (mode === "source_parse") {
    const value: EditOnlyParsedExpenseMoney = {
      ...empty,
      outcome: "edit_only_amount_incomplete",
      sourceTotalAmountCents: ZERO_EXPENSE_CENTS,
      fixedFeesCents: ZERO_EXPENSE_CENTS,
      items: [],
    };
    deepFreeze(value);
    return { ok: true, value };
  }
  if (mode === "draft") {
    const value: EmptyPersistableDraftMoney = {
      ...empty,
      outcome: "empty_draft",
      totalAmountCents: ZERO_EXPENSE_CENTS,
      fixedFeesCents: ZERO_EXPENSE_CENTS,
      items: [],
    };
    deepFreeze(value);
    return { ok: true, value };
  }
  // scan_review rejects an empty/zero expense.
  return err({ code: "incomplete_expense" });
}

