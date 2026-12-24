import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import { MAX_EXPENSE_QUANTITY_MILLIUNITS } from "@/shared/kernel/quantity";
import type { ValidationResult } from "@/shared/kernel/result";

/**
 * Assignment-room claim math: raw tick conversion, tick-weighted item
 * allocation, and canonical expense materialization.
 *
 * Room ticks are the resolution of item claims: one milliunit of item quantity
 * is `ROOM_TICKS_PER_MILLIUNIT` ticks. 120 is divisible by every allowed claim
 * denominator (1, 2, 3, 4, 5, 6, 8, 10), so tick conversion is always an exact
 * integer product — nothing here rounds. The full capacity of the largest
 * quantity (`999.999`) is 119_999_999_880 ticks, safely below 2^53.
 *
 * Tick weights are not money: the per-expense cent cap must never bound them.
 * `allocateByWeights` validates weights as money and cannot take raw ticks, so
 * the item allocator below reimplements the same largest-remainder algorithm
 * with bigint products and tick-range validation instead. Fees reuse the
 * existing allocators unchanged: `computeServiceFeeCents` stays authoritative
 * for the fee itself, `allocateByWeights` distributes service-fee cents by
 * item shares, and `allocateEvenly` distributes the fixed fee.
 *
 * Failures reuse the existing `ExpenseMoneyIssue` codes (the default issue
 * type of `ValidationResult`): structural or identity defects (non-integer,
 * negative, zero, unknown id, ineligible payer) report `invalid_cents` with a
 * path naming the offending input; bound violations report
 * `amount_out_of_range`; an item whose active claims fall short of capacity
 * reports `incomplete_expense` and an overclaim reports
 * `allocation_exceeds_total`; fee and item fields reuse `invalid_service_fee`,
 * `invalid_quantity`, and `invalid_item_cents`.
 */

/** Room tick resolution: ticks per milliunit of item quantity. */
export const ROOM_TICKS_PER_MILLIUNIT = 120 as const;

/** Ticks in one whole item. */
export const ROOM_TICKS_PER_UNIT = 1_000 * ROOM_TICKS_PER_MILLIUNIT;

/**
 * Tick capacity of the largest claimable quantity:
 * `MAX_EXPENSE_QUANTITY_MILLIUNITS * ROOM_TICKS_PER_MILLIUNIT`. Stays below
 * 2^53, so every tick value is a safe integer.
 */
export const MAX_CLAIM_TICKS =
  MAX_EXPENSE_QUANTITY_MILLIUNITS * ROOM_TICKS_PER_MILLIUNIT;

/** Denominators that divide `ROOM_TICKS_PER_MILLIUNIT` exactly. */
const CLAIM_DENOMINATORS = new Set<number>([1, 2, 3, 4, 5, 6, 8, 10]);

export function fail<T>(issue: ExpenseMoneyIssue): ValidationResult<T, ExpenseMoneyIssue> {
  return { ok: false, issue };
}

/** Shared quantity guard: safe, positive, within the quantity bound. */
function quantityIssue(quantityMilliunits: number): ExpenseMoneyIssue | null {
  if (
    !Number.isFinite(quantityMilliunits) ||
    !Number.isInteger(quantityMilliunits) ||
    quantityMilliunits <= 0
  ) {
    return { code: "invalid_cents", path: ["quantityMilliunits"] };
  }
  if (quantityMilliunits > MAX_EXPENSE_QUANTITY_MILLIUNITS) {
    return { code: "amount_out_of_range", path: ["quantityMilliunits"] };
  }
  return null;
}

/** Exact tick product, range-checked against the tick capacity bound. */
function ticksResult(ticksBig: bigint): ValidationResult<number, ExpenseMoneyIssue> {
  if (ticksBig > BigInt(MAX_CLAIM_TICKS)) {
    return { ok: false, issue: { code: "amount_out_of_range", path: ["ticks"] } };
  }
  return { ok: true, value: Number(ticksBig) };
}

/**
 * Exact claim ticks for a plain quantity: `quantityMilliunits * 120`.
 * Rejects zero, negative, fractional, nonfinite, and above-bound quantities
 * explicitly instead of rounding; the maximum quantity yields
 * `119_999_999_880` ticks without overflow.
 */
export function claimTicksForQuantity(
  quantityMilliunits: number,
): ValidationResult<number, ExpenseMoneyIssue> {
  const issue = quantityIssue(quantityMilliunits);
  if (issue) return fail(issue);
  return ticksResult(
    BigInt(quantityMilliunits) * BigInt(ROOM_TICKS_PER_MILLIUNIT),
  );
}

/**
 * Exact claim ticks for a fraction of a quantity:
 * `quantityMilliunits * numerator * (120 / denominator)`. Every allowed
 * denominator divides 120, so the product is exact for any safe quantity.
 * Validates the quantity, denominator membership in `1, 2, 3, 4, 5, 6, 8, 10`,
 * and `0 <= numerator <= denominator`; a numerator above the denominator
 * fails instead of being clamped.
 */
export function claimTicksForFraction(
  quantityMilliunits: number,
  numerator: number,
  denominator: number,
): ValidationResult<number, ExpenseMoneyIssue> {
  const issue = quantityIssue(quantityMilliunits);
  if (issue) return fail(issue);
  if (!Number.isInteger(numerator) || numerator < 0) {
    return fail({ code: "invalid_cents", path: ["numerator"] });
  }
  if (!CLAIM_DENOMINATORS.has(denominator)) {
    return fail({ code: "invalid_cents", path: ["denominator"] });
  }
  if (numerator > denominator) {
    return fail({ code: "amount_out_of_range", path: ["numerator"] });
  }
  const ticksPerDenominator = ROOM_TICKS_PER_MILLIUNIT / denominator;
  return ticksResult(
    BigInt(quantityMilliunits) *
      BigInt(numerator) *
      BigInt(ticksPerDenominator),
  );
}
