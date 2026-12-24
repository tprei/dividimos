import { describe, expect, it } from "vitest";
import {
  computeServiceFeeCents,
  formatServiceFeeBasisPoints,
  parseServiceFeeBasisPoints,
  type ServiceFeeBasisPoints,
} from "@/shared/kernel/service-fee";
import { parseExpenseCents, MAX_EXPENSE_CENTS, type ExpenseCents } from "@/shared/kernel/cents";
// Local helpers: tests obtain branded values only through the parsers, the way
// production code must. `c`/`bp` assume a valid literal and unwrap the result.
function c(value: number): ExpenseCents {
  const r = parseExpenseCents(value, "allow");
  if (!r.ok) throw new Error(`test fixture: invalid cents ${value}`);
  return r.value;
}
function bp(value: number): ServiceFeeBasisPoints {
  const r = parseServiceFeeBasisPoints(value);
  if (!r.ok) throw new Error(`test fixture: invalid bps ${value}`);
  return r.value;
}

describe("parseServiceFeeBasisPoints", () => {
  it("accepts [0, 10_000]", () => {
    expect(parseServiceFeeBasisPoints(0)).toEqual({ ok: true, value: 0 });
    expect(parseServiceFeeBasisPoints(10_000)).toEqual({ ok: true, value: 10_000 });
  });

  it("rejects outside the 0–100% range", () => {
    expect(parseServiceFeeBasisPoints(10_001).ok).toBe(false);
    expect(parseServiceFeeBasisPoints(-1).ok).toBe(false);
    expect(parseServiceFeeBasisPoints(10.5).ok).toBe(false);
  });
});

describe("formatServiceFeeBasisPoints", () => {
  it("formats integer quotient/remainder", () => {
    expect(formatServiceFeeBasisPoints(bp(1055))).toBe("10,55%");
    expect(formatServiceFeeBasisPoints(bp(1000))).toBe("10%");
    expect(formatServiceFeeBasisPoints(bp(1))).toBe("0,01%");
    expect(formatServiceFeeBasisPoints(bp(0))).toBe("0%");
  });
});

describe("computeServiceFeeCents", () => {
  it("rounds half up at the centavo boundary", () => {
    // 1 cent at 50%: floor((1*5000 + 5000)/10000) = 1
    expect(computeServiceFeeCents(c(1), bp(5000))).toEqual({ ok: true, value: 1 });
    // 1 cent at 1bp: floor((1 + 5000)/10000) = 0 (small rate rounds to zero)
    expect(computeServiceFeeCents(c(1), bp(1))).toEqual({ ok: true, value: 0 });
    // 12345 cents at 10%: floor((12345*1000 + 5000)/10000) = 1235
    expect(computeServiceFeeCents(c(12345), bp(1000))).toEqual({ ok: true, value: 1235 });
  });

  it("handles zero rate and zero subtotal", () => {
    expect(computeServiceFeeCents(c(100), bp(0))).toEqual({ ok: true, value: 0 });
    expect(computeServiceFeeCents(c(0), bp(1000))).toEqual({ ok: true, value: 0 });
  });

  it("matches the persisted SQL formula on exact half-centavo fees", () => {
    // Each subtotal times rate lands exactly on .5 of a centavo; half-up rounds it up.
    expect(computeServiceFeeCents(c(5000), bp(57))).toEqual({ ok: true, value: 29 });
    expect(computeServiceFeeCents(c(5000), bp(69))).toEqual({ ok: true, value: 35 });
    expect(computeServiceFeeCents(c(375), bp(920))).toEqual({ ok: true, value: 35 });
    expect(computeServiceFeeCents(c(250), bp(6460))).toEqual({ ok: true, value: 162 });
  });

  it("rejects invalid subtotal and rate instead of throwing", () => {
    expect(computeServiceFeeCents(1.5, 1000)).toEqual({
      ok: false,
      issue: { code: "invalid_cents", path: [] },
    });
    expect(computeServiceFeeCents(-1, 1000).ok).toBe(false);
    expect(computeServiceFeeCents(Number.NaN, 1000).ok).toBe(false);
    expect(computeServiceFeeCents(Number.POSITIVE_INFINITY, 1000).ok).toBe(false);
    expect(computeServiceFeeCents(MAX_EXPENSE_CENTS + 1, 1000)).toEqual({
      ok: false,
      issue: { code: "amount_out_of_range", path: [] },
    });
    expect(computeServiceFeeCents(c(100), 10.5)).toEqual({
      ok: false,
      issue: { code: "invalid_service_fee", path: [] },
    });
    expect(computeServiceFeeCents(c(100), -1).ok).toBe(false);
    expect(computeServiceFeeCents(c(100), Number.NaN).ok).toBe(false);
    expect(computeServiceFeeCents(c(100), Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(computeServiceFeeCents(c(100), 10_001).ok).toBe(false);
  });
});
