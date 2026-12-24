import type { ValidationResult } from "@/shared/kernel/result";
import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import type { ExpenseCents } from "@/shared/kernel/cents";
import { parseExpenseCents, MAX_EXPENSE_CENTS_BIG, brandExpenseCents } from "@/shared/kernel/cents";

declare const serviceFeeBasisPointsBrand: unique symbol;

/** Integer service-fee rate in `[0, 10_000]` basis points (0.00%–100.00%). */
export type ServiceFeeBasisPoints = number & {
  readonly [serviceFeeBasisPointsBrand]: true;
};

export function brandServiceFeeBasisPoints(value: number): ServiceFeeBasisPoints {
  return value as ServiceFeeBasisPoints;
}

export const ZERO_SERVICE_FEE_BASIS_POINTS = brandServiceFeeBasisPoints(0);

export const MAX_SERVICE_FEE_BASIS_POINTS = brandServiceFeeBasisPoints(10_000);

export type ZeroServiceFeeBasisPoints = typeof ZERO_SERVICE_FEE_BASIS_POINTS;

/** Parse an unknown value as `ServiceFeeBasisPoints` in `[0, 10_000]`. */
export function parseServiceFeeBasisPoints(
  value: unknown,
): ValidationResult<ServiceFeeBasisPoints, ExpenseMoneyIssue> {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > MAX_SERVICE_FEE_BASIS_POINTS
  ) {
    return { ok: false, issue: { code: "invalid_service_fee", path: [] } };
  }
  return { ok: true, value: brandServiceFeeBasisPoints(value) };
}

/**
 * Format basis points as a percent string using integer quotient/remainder.
 * `1_055 -> "10,55%"`, `1_000 -> "10%"`, `1 -> "0,01%"`.
 */
export function formatServiceFeeBasisPoints(
  rate: ServiceFeeBasisPoints | number,
): string {
  const rateNum = rate as number;
  const wholePercent = Math.floor(rateNum / 100);
  const remainderBps = rateNum - wholePercent * 100;
  if (remainderBps === 0) {
    return `${wholePercent}%`;
  }
  return `${wholePercent},${remainderBps.toString().padStart(2, "0")}%`;
}

const BASIS_POINTS_DIVISOR = BigInt(10_000);
const HALF_UP_BIAS = BigInt(5_000);

/**
 * Half-up service fee: `floor((subtotal * bps + 5_000) / 10_000)` in `bigint`.
 * All operands are nonnegative, so this is documented round-half-up and equals
 * PostgreSQL's positive half-away result. Rejects a non-integer, negative,
 * NaN, Infinity, or above-cap subtotal or rate before any arithmetic, and a
 * derived fee above the cap.
 */
export function computeServiceFeeCents(
  subtotal: ExpenseCents | number,
  rate: ServiceFeeBasisPoints | number,
): ValidationResult<ExpenseCents, ExpenseMoneyIssue> {
  const subtotalResult = parseExpenseCents(subtotal, "allow");
  if (!subtotalResult.ok) {
    return subtotalResult;
  }
  const rateResult = parseServiceFeeBasisPoints(rate);
  if (!rateResult.ok) {
    return rateResult;
  }
  const fee =
    (BigInt(subtotalResult.value) * BigInt(rateResult.value) + HALF_UP_BIAS) /
    BASIS_POINTS_DIVISOR;
  if (fee > MAX_EXPENSE_CENTS_BIG) {
    return {
      ok: false,
      issue: { code: "derived_amount_out_of_range", field: "service_fee" },
    };
  }
  return { ok: true, value: brandExpenseCents(Number(fee)) };
}
