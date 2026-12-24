import type { ZeroPolicy, ExpenseCents } from "@/shared/kernel/cents";
import { MAX_EXPENSE_CENTS, brandExpenseCents } from "@/shared/kernel/cents";
import type { AllocationBasisPoints } from "@/shared/kernel/allocation";
import { brandAllocationBasisPoints } from "@/shared/kernel/allocation";
import type { ValidationResult } from "@/shared/kernel/result";
import type { ServiceFeeBasisPoints } from "@/shared/kernel/service-fee";
import {
  MAX_SERVICE_FEE_BASIS_POINTS,
  brandServiceFeeBasisPoints,
} from "@/shared/kernel/service-fee";

export type ExpenseCentsTextFormat = "plain_decimal";

export type ExpenseTextIssue =
  | Readonly<{ code: "required" }>
  | Readonly<{ code: "invalid_format" }>
  | Readonly<{ code: "negative" }>
  | Readonly<{ code: "excess_precision" }>
  | Readonly<{ code: "out_of_range" }>;

export type ExpenseCentsTextOptions = Readonly<{
  format: ExpenseCentsTextFormat;
  zeroPolicy: ZeroPolicy;
}>;

// Lenient decimal shape so too-many fractional digits classify as
// `excess_precision` rather than a generic `invalid_format`.
const PLAIN_DECIMAL_RE = /^(?:0|[1-9][0-9]*)(?:[.,][0-9]+)?$/;

function fail<T>(issue: ExpenseTextIssue): ValidationResult<T, ExpenseTextIssue> {
  return { ok: false, issue };
}

/**
 * Parse canonical money text into `ExpenseCents` under the chosen grammar.
 *
 * - `plain_decimal`: ungrouped decimal with at most two fractional digits.
 *
 * Empty input is `required` (or zero under `emptyBehavior`-equivalent
 * `zeroPolicy: "allow"` only when the grammar yields zero). Signs, exponent
 * notation, excess fractional digits, mixed separators, surrounding
 * whitespace, and over-max values fail without
 * normalization.
 */
export function parseExpenseCentsText(
  text: string,
  options: ExpenseCentsTextOptions,
): ValidationResult<ExpenseCents, ExpenseTextIssue> {
  if (typeof text !== "string" || text.length === 0) {
    return fail({ code: "required" });
  }
  let cents: number;
  if (!PLAIN_DECIMAL_RE.test(text)) {
    return fail({ code: "invalid_format" });
  }
  const normalized = text.replace(",", ".");
  const dotIndex = normalized.indexOf(".");
  if (dotIndex === -1) {
    cents = Number(normalized) * 100;
  } else {
    const decimals = normalized.length - dotIndex - 1;
    if (decimals > 2) {
      return fail({ code: "excess_precision" });
    }
    const scaled = decimals === 1 ? `${normalized}0` : normalized;
    cents = Number(scaled.replace(".", ""));
  }
  if (!Number.isSafeInteger(cents) || cents < 0) {
    return fail({ code: "out_of_range" });
  }
  if (cents > MAX_EXPENSE_CENTS) {
    return fail({ code: "out_of_range" });
  }
  if (options.zeroPolicy === "positive" && cents === 0) {
    return fail({ code: "out_of_range" });
  }
  return { ok: true, value: brandExpenseCents(cents) };
}

/**
 * Parse service-fee percent text into `ServiceFeeBasisPoints`.
 *
 * Uses the ungrouped decimal grammar with at most two fractional digits and
 * the comma/dot separators of the locale contract; converts exactly to basis
 * points (e.g. `10,55` -> 1055) and enforces 0.00%–100.00%.
 */
export function parseServiceFeeBasisPointsText(
  text: string,
): ValidationResult<ServiceFeeBasisPoints, ExpenseTextIssue> {
  if (typeof text !== "string" || text.length === 0) {
    return fail({ code: "required" });
  }
  if (!PLAIN_DECIMAL_RE.test(text)) {
    return fail({ code: "invalid_format" });
  }
  const normalized = text.replace(",", ".");
  const dotIndex = normalized.indexOf(".");
  let basisPoints: number;
  if (dotIndex === -1) {
    basisPoints = Number(normalized) * 100;
  } else {
    const decimals = normalized.length - dotIndex - 1;
    if (decimals > 2) {
      return fail({ code: "excess_precision" });
    }
    const scaled = decimals === 1 ? `${normalized}0` : normalized;
    basisPoints = Number(scaled.replace(".", ""));
  }
  if (!Number.isSafeInteger(basisPoints) || basisPoints < 0) {
    return fail({ code: "out_of_range" });
  }
  if (basisPoints > MAX_SERVICE_FEE_BASIS_POINTS) {
    return fail({ code: "out_of_range" });
  }
  return { ok: true, value: brandServiceFeeBasisPoints(basisPoints) };
}

/**
 * Parse allocation percent text into `AllocationBasisPoints` in `[0, 10_000]`.
 * Same grammar as the service-fee parser; never uses `parseFloat` or rounding.
 */
export function parseAllocationPercentText(
  text: string,
): ValidationResult<AllocationBasisPoints, ExpenseTextIssue> {
  const parsed = parseServiceFeeBasisPointsText(text);
  if (!parsed.ok) {
    return parsed;
  }
  return { ok: true, value: brandAllocationBasisPoints(parsed.value as number) };
}
