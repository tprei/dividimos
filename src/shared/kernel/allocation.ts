import type { ExpenseCents } from "@/shared/kernel/cents";
import {
  parseExpenseCents,
  ZERO_EXPENSE_CENTS,
  MAX_EXPENSE_CENTS,
  brandExpenseCents,
} from "@/shared/kernel/cents";
import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import { err } from "@/shared/kernel/money-issue";
import type { ValidationResult } from "@/shared/kernel/result";

declare const allocationBasisPointsBrand: unique symbol;

/** Integer allocation percent in `[0, 10_000]` basis points (0.00%–100.00%). */
export type AllocationBasisPoints = number & {
  readonly [allocationBasisPointsBrand]: true;
};

export function brandAllocationBasisPoints(value: number): AllocationBasisPoints {
  return value as AllocationBasisPoints;
}

export const MAX_ALLOCATION_BASIS_POINTS = brandAllocationBasisPoints(10_000);

/**
 * Distribute `total` across `weights` proportionally.
 *
 * `base_i = floor(total * weight_i / sumWeights)` in `bigint`; remaining cents
 * are assigned one each by descending exact remainder, ties broken by ascending
 * index (participant order). Rejects zero entities, zero total weight for a
 * nonzero total, any non-integer, negative, NaN, Infinity, or above-cap total
 * or weight (`invalid_cents`/`amount_out_of_range`), and any derived value
 * above the cap. Total zero returns an explicit zero vector for existing
 * consumer identities.
 */
export function allocateByWeights(
  total: ExpenseCents | number,
  weights: readonly (ExpenseCents | number)[],
): ValidationResult<readonly ExpenseCents[], ExpenseMoneyIssue> {
  const entityCount = weights.length;
  if (entityCount === 0) {
    return err({ code: "invalid_allocation_weights", reason: "no_entities" });
  }
  const totalResult = parseExpenseCents(total, "allow");
  if (!totalResult.ok) {
    return totalResult;
  }
  for (let i = 0; i < weights.length; i++) {
    const weightResult = parseExpenseCents(weights[i], "allow");
    if (!weightResult.ok) {
      return err(
        weightResult.issue.code === "amount_out_of_range"
          ? { code: "amount_out_of_range", path: ["weights", i] }
          : { code: "invalid_cents", path: ["weights", i] },
      );
    }
  }
  const zeroVector = Object.freeze(
    weights.map(() => ZERO_EXPENSE_CENTS),
  ) as readonly ExpenseCents[];
  if (totalResult.value === 0) {
    return { ok: true, value: zeroVector };
  }
  let weightSum = BigInt(0);
  for (const w of weights) {
    weightSum += BigInt(w as number);
  }
  if (weightSum === BigInt(0)) {
    return err({ code: "invalid_allocation_weights", reason: "zero_weight" });
  }
  const totalBig = BigInt(totalResult.value);
  const bases: bigint[] = [];
  const remainders: bigint[] = [];
  let baseSum = BigInt(0);
  for (const w of weights) {
    const product = totalBig * BigInt(w as number);
    const base = product / weightSum;
    bases.push(base);
    remainders.push(product - base * weightSum);
    baseSum += base;
  }
  const toDistribute = Number(totalBig - baseSum);
  const order = remainders
    .map((remainder, index) => ({ remainder, index }))
    .sort((a, b) =>
      a.remainder === b.remainder
        ? a.index - b.index
        : a.remainder > b.remainder
          ? -1
          : 1,
    );
  const result: number[] = bases.map((b) => Number(b));
  for (let k = 0; k < toDistribute; k++) {
    result[order[k].index] += 1;
  }
  const branded = result.map((c) => {
    if (c > (MAX_EXPENSE_CENTS as number)) {
      return null;
    }
    return brandExpenseCents(c);
  });
  if (branded.some((c) => c === null)) {
    return err({ code: "amount_out_of_range", path: [] });
  }
  return { ok: true, value: Object.freeze(branded as readonly ExpenseCents[]) };
}

/**
 * Distribute `total` evenly across `count` entities using quotient/remainder
 * in participant order. Equivalent to `allocateByWeights` with equal weights.
 * Rejects a non-integer, negative, NaN, Infinity, or above-cap total, so a
 * truncated negative remainder can never silently drop the exact-sum contract.
 */
export function allocateEvenly(
  total: ExpenseCents | number,
  count: number,
): ValidationResult<readonly ExpenseCents[], ExpenseMoneyIssue> {
  if (!Number.isInteger(count) || count < 0) {
    return err({ code: "invalid_allocation_weights", reason: "no_entities" });
  }
  if (count === 0) {
    if ((total as number) === 0) {
      return { ok: true, value: Object.freeze([] as readonly ExpenseCents[]) };
    }
    return err({ code: "invalid_allocation_weights", reason: "no_entities" });
  }
  const totalResult = parseExpenseCents(total, "allow");
  if (!totalResult.ok) {
    return totalResult;
  }
  const totalBig = BigInt(totalResult.value);
  const base = totalBig / BigInt(count);
  const remainder = Number(totalBig - base * BigInt(count));
  const result: ExpenseCents[] = [];
  for (let i = 0; i < count; i++) {
    result.push(brandExpenseCents(Number(base) + (i < remainder ? 1 : 0)));
  }
  return { ok: true, value: Object.freeze(result) };
}

/**
 * An even split without the R$ 999.999,99 cap of `allocateEvenly`. A draft can
 * pass the cap while someone types; saving it is what refuses it.
 */
export function splitEvenly(totalCents: number, count: number): number[] {
  const each = Math.floor(totalCents / count);
  const remainder = totalCents - each * count;
  return Array.from({ length: count }, (_, index) => each + (index < remainder ? 1 : 0));
}

/**
 * Distribute `total` across basis-point weights (percentage mode). Requires
 * the weights to sum exactly `MAX_ALLOCATION_BASIS_POINTS` (100.00%); under or
 * over is `invalid_allocation_weights/percentage_total` and is never normalized.
 */
export function allocateByBasisPoints(
  total: ExpenseCents | number,
  weights: readonly (AllocationBasisPoints | number)[],
): ValidationResult<readonly ExpenseCents[], ExpenseMoneyIssue> {
  if (weights.length === 0) {
    return err({ code: "invalid_allocation_weights", reason: "no_entities" });
  }
  let sum = 0;
  for (const w of weights) {
    sum += w as number;
  }
  if (sum !== (MAX_ALLOCATION_BASIS_POINTS as number)) {
    return err({
      code: "invalid_allocation_weights",
      reason: "percentage_total",
    });
  }
  const asCents = weights.map((w) => brandExpenseCents(w as number));
  return allocateByWeights(total, asCents);
}
