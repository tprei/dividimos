import { describe, expect, it } from "vitest";
import { parseAllocationPercentText } from "@/shared/kernel/decimal-text";
import {
  allocateByBasisPoints,
  allocateByWeights,
  allocateEvenly,
  type AllocationBasisPoints,
} from "@/shared/kernel/allocation";
import { parseExpenseCents, MAX_EXPENSE_CENTS, type ExpenseCents } from "@/shared/kernel/cents";
// Local helpers: tests obtain branded values only through the parsers, the way
// production code must. `c`/`bp` assume a valid literal and unwrap the result.
function c(value: number): ExpenseCents {
  const r = parseExpenseCents(value, "allow");
  if (!r.ok) throw new Error(`test fixture: invalid cents ${value}`);
  return r.value;
}
function pct(text: string): AllocationBasisPoints {
  const r = parseAllocationPercentText(text);
  if (!r.ok) throw new Error(`test fixture: invalid percent ${text}`);
  return r.value;
}

describe("allocateByWeights", () => {
  it("returns an exact-sum vector", () => {
    const result = allocateByWeights(c(100), [c(1), c(1), c(2)]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const sum = result.value.reduce((a, b) => a + (b as number), 0);
      expect(sum).toBe(100);
      expect(result.value[0]).toBe(result.value[1]);
    }
  });

  it("distributes the one-cent remainder by index tie-break", () => {
    const result = allocateByWeights(c(100), [c(1), c(1), c(1)]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value as readonly number[]).toEqual([34, 33, 33]);
    }
  });

  it("returns an explicit zero vector for total zero", () => {
    const result = allocateByWeights(c(0), [c(5), c(5)]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value as readonly number[]).toEqual([0, 0]);
    }
  });

  it("rejects no entities and zero total weight for nonzero total", () => {
    expect(allocateByWeights(c(100), []).ok).toBe(false);
    expect(allocateByWeights(c(100), [c(0), c(0)]).ok).toBe(false);
  });

  it("rejects invalid totals instead of throwing", () => {
    expect(allocateByWeights(1.5, [c(1), c(1)])).toEqual({
      ok: false,
      issue: { code: "invalid_cents", path: [] },
    });
    expect(allocateByWeights(-5, [c(1), c(1)]).ok).toBe(false);
    expect(allocateByWeights(Number.NaN, [c(1), c(1)]).ok).toBe(false);
    expect(allocateByWeights(Number.POSITIVE_INFINITY, [c(1), c(1)]).ok).toBe(false);
    expect(allocateByWeights(MAX_EXPENSE_CENTS + 1, [c(1), c(1)])).toEqual({
      ok: false,
      issue: { code: "amount_out_of_range", path: [] },
    });
  });

  it("rejects invalid weights with the offending index in the issue path", () => {
    expect(allocateByWeights(c(100), [c(50), 2.5])).toEqual({
      ok: false,
      issue: { code: "invalid_cents", path: ["weights", 1] },
    });
    expect(allocateByWeights(c(100), [c(50), -1])).toEqual({
      ok: false,
      issue: { code: "invalid_cents", path: ["weights", 1] },
    });
    expect(allocateByWeights(c(100), [Number.NaN, c(50)])).toEqual({
      ok: false,
      issue: { code: "invalid_cents", path: ["weights", 0] },
    });
    expect(allocateByWeights(c(100), [Number.POSITIVE_INFINITY, c(50)]).ok).toBe(false);
    expect(allocateByWeights(c(100), [MAX_EXPENSE_CENTS + 1, c(50)])).toEqual({
      ok: false,
      issue: { code: "amount_out_of_range", path: ["weights", 0] },
    });
  });
});

describe("allocateEvenly", () => {
  it("uses quotient and remainder in participant order", () => {
    const result = allocateEvenly(c(100), 3);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value as readonly number[]).toEqual([34, 33, 33]);
    }
  });

  it("handles exact division and zero total", () => {
    const exact = allocateEvenly(c(99), 3);
    const zero = allocateEvenly(c(0), 3);
    expect(exact.ok && (exact.value as readonly number[])).toEqual([33, 33, 33]);
    expect(zero.ok && (zero.value as readonly number[])).toEqual([0, 0, 0]);
  });

  it("keeps the exact-sum contract on remainders and a single entity", () => {
    const oneAcrossThree = allocateEvenly(c(1), 3);
    expect(oneAcrossThree.ok && (oneAcrossThree.value as readonly number[])).toEqual([1, 0, 0]);
    const single = allocateEvenly(c(MAX_EXPENSE_CENTS), 1);
    expect(single.ok && (single.value as readonly number[])).toEqual([MAX_EXPENSE_CENTS]);
  });

  it("rejects negative, fractional, NaN, Infinity, and above-cap totals", () => {
    expect(allocateEvenly(-5, 2)).toEqual({
      ok: false,
      issue: { code: "invalid_cents", path: [] },
    });
    expect(allocateEvenly(-1, 3).ok).toBe(false);
    expect(allocateEvenly(1.5, 2).ok).toBe(false);
    expect(allocateEvenly(Number.NaN, 2).ok).toBe(false);
    expect(allocateEvenly(Number.POSITIVE_INFINITY, 2).ok).toBe(false);
    expect(allocateEvenly(MAX_EXPENSE_CENTS + 1, 1)).toEqual({
      ok: false,
      issue: { code: "amount_out_of_range", path: [] },
    });
  });

  it("preserves the exact-sum invariant for every accepted input", () => {
    for (const total of [0, 1, 2, 3, 7, 100, 999, 1001, 12345, 99_999_999]) {
      for (const count of [1, 2, 3, 5, 7]) {
        const result = allocateEvenly(total, count);
        expect(result.ok).toBe(true);
        if (result.ok) {
          const sum = result.value.reduce((a, b) => a + (b as number), 0);
          expect(sum).toBe(total);
          expect(result.value).toHaveLength(count);
        }
      }
    }
  });

  it("matches allocateByWeights with equal weights", () => {
    const even = allocateEvenly(c(101), 4);
    const weighted = allocateByWeights(c(101), [c(1), c(1), c(1), c(1)]);
    expect(even.ok && weighted.ok).toBe(true);
    if (even.ok && weighted.ok) {
      expect(even.value as readonly number[]).toEqual(weighted.value as readonly number[]);
    }
  });
});

describe("allocateByBasisPoints", () => {
  it("allocates by percentage and rejects a non-100% sum", () => {
    const r = allocateByBasisPoints(c(100), [pct("33,33"), pct("66,67")]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      const sum = r.value.reduce((a, b) => a + (b as number), 0);
      expect(sum).toBe(100);
    }
    const bad = allocateByBasisPoints(c(100), [pct("40"), pct("40")]);
    expect(bad.ok).toBe(false);
  });
});
