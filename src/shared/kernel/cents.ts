/**
 * Domain-neutral safe-integer minor-unit currency brands and formatter.
 *
 * This module knows no expense, settlement, or balance maximum. It owns only
 * the structural guarantee that a cent value is a safe integer in minor units
 * (centavos). Expense, settlement, and cumulative-balance domains refine these
 * base brands with their own runtime bounds; callers never assert a base brand.
 *
 * Per issue #477: `formatBRL` converts an already-safe integer to `bigint` and
 * never divides by 100 in floating point, so a value near `Number.MAX_SAFE_INTEGER`
 * loses no cents. The TypeScript target is ES2017, so every `bigint` constant is
 * constructed with `BigInt(...)` rather than a literal (`100n` is ES2020 syntax).
 */

import type { ValidationResult } from "@/shared/kernel/result";
import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";

declare const safeMinorUnitCentsBrand: unique symbol;
declare const signedSafeMinorUnitCentsBrand: unique symbol;

/** Nonnegative safe integer in minor units (centavos), `[0, Number.MAX_SAFE_INTEGER]`. */
export type SafeMinorUnitCents = number & {
  readonly [safeMinorUnitCentsBrand]: true;
};

/** Signed safe integer in minor units, `[-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]`. */
export type SignedSafeMinorUnitCents = number & {
  readonly [signedSafeMinorUnitCentsBrand]: true;
};

export type CurrencyResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{
      ok: false;
      issue: "not_number" | "nonfinite" | "fractional" | "unsafe" | "negative";
    }>;

/**
 * Accepts a safe integer in `[0, Number.MAX_SAFE_INTEGER]`.
 *
 * Rejects strings, booleans, objects, `NaN`, infinities, fractions, unsafe
 * integers, and negative values. Provider/parser boundaries never call
 * `Math.round`, `parseFloat`, or unary coercion before this.
 */
export function parseSafeMinorUnitCents(
  value: unknown,
): CurrencyResult<SafeMinorUnitCents> {
  if (typeof value !== "number") {
    return { ok: false, issue: "not_number" };
  }
  if (!Number.isFinite(value)) {
    return { ok: false, issue: "nonfinite" };
  }
  if (!Number.isInteger(value)) {
    return { ok: false, issue: "fractional" };
  }
  if (!Number.isSafeInteger(value)) {
    return { ok: false, issue: "unsafe" };
  }
  if (value < 0) {
    return { ok: false, issue: "negative" };
  }
  return { ok: true, value: value as SafeMinorUnitCents };
}

const minorUnitsPerReal = BigInt(100);

const integralReaisFormatter = new Intl.NumberFormat("pt-BR", {
  useGrouping: true,
  maximumFractionDigits: 0,
});

/**
 * Format a safe-integer minor-unit value as a BRL string.
 *
 * Accepts a branded `SafeMinorUnitCents`/`SignedSafeMinorUnitCents` (the
 * compile-time proof used once issue #468's snapshot loader brands the storage
 * type surface) or, as an interim read/display boundary, a raw `number` whose
 * value is already a safe integer in minor units. The value is converted to
 * `bigint` before any arithmetic, so values near `Number.MAX_SAFE_INTEGER` lose
 * no cents. Does not apply any expense cap and never clamps. Negative output
 * uses the existing `-R$ <reais>,<cents>` convention; nonnegative output uses
 * `R$ <reais>,<cents>` with a non-breaking space separator.
 *
 * This replaces the previous lossy `BRL.format(cents / 100)` float path.
 */
export function formatBRL(
  cents: SafeMinorUnitCents | SignedSafeMinorUnitCents | number,
): string {
  const signed = cents as number;
  const isNegative = signed < 0;
  const absolute = BigInt(isNegative ? -signed : signed);
  const reais = absolute / minorUnitsPerReal;
  const remainder = absolute % minorUnitsPerReal;
  const reaisText = integralReaisFormatter.format(reais);
  const centsText = remainder.toString().padStart(2, "0");
  const prefix = isNegative ? "-R$\u00a0" : "R$\u00a0";
  return `${prefix}${reaisText},${centsText}`;
}

declare const expenseCentsBrand: unique symbol;
declare const signedExpenseCentsBrand: unique symbol;

/** Nonnegative integer centavos in `[0, MAX_EXPENSE_CENTS]`. */
export type ExpenseCents = SafeMinorUnitCents & {
  readonly [expenseCentsBrand]: true;
};

/** Signed integer centavos in `[-MAX_EXPENSE_CENTS, MAX_EXPENSE_CENTS]`. */
export type SignedExpenseCents = SignedSafeMinorUnitCents & {
  readonly [signedExpenseCentsBrand]: true;
};

export function brandExpenseCents(value: number): ExpenseCents {
  return value as ExpenseCents;
}
export function brandSignedExpenseCents(value: number): SignedExpenseCents {
  return value as SignedExpenseCents;
}

export const ZERO_EXPENSE_CENTS = brandExpenseCents(0);

export const MAX_EXPENSE_CENTS = brandExpenseCents(99_999_999);

export type ZeroExpenseCents = typeof ZERO_EXPENSE_CENTS;

export type ZeroPolicy = "allow" | "positive";

/**
 * Parse an unknown value as `ExpenseCents`.
 *
 * `zeroPolicy: "allow"` accepts `[0, MAX_EXPENSE_CENTS]`; `"positive"` accepts
 * `[1, MAX_EXPENSE_CENTS]`. Strings, booleans, objects, `NaN`, infinities,
 * fractions, unsafe integers, negatives, and values above the cap fail.
 */
export function parseExpenseCents(
  value: unknown,
  zeroPolicy: ZeroPolicy,
): ValidationResult<ExpenseCents, ExpenseMoneyIssue> {
  const parsed = parseSafeMinorUnitCents(value);
  if (!parsed.ok) {
    return { ok: false, issue: { code: "invalid_cents", path: [] } };
  }
  if (value as number > MAX_EXPENSE_CENTS) {
    return { ok: false, issue: { code: "amount_out_of_range", path: [] } };
  }
  if (zeroPolicy === "positive" && (value as number) === 0) {
    return { ok: false, issue: { code: "amount_out_of_range", path: [] } };
  }
  return { ok: true, value: brandExpenseCents(value as number) };
}

export const MAX_EXPENSE_CENTS_BIG = BigInt(MAX_EXPENSE_CENTS as number);

/**
 * Overflow-checked sum of `ExpenseCents`. Rejects a derived result above
 * `MAX_EXPENSE_CENTS`; never divides or rounds.
 */
export function sumExpenseCents(
  values: readonly ExpenseCents[],
): ValidationResult<ExpenseCents, ExpenseMoneyIssue> {
  let acc = BigInt(0);
  for (const v of values) {
    acc += BigInt(v as number);
  }
  if (acc > MAX_EXPENSE_CENTS_BIG) {
    return {
      ok: false,
      issue: { code: "derived_amount_out_of_range", field: "payer_total" },
    };
  }
  return { ok: true, value: brandExpenseCents(Number(acc)) };
}
