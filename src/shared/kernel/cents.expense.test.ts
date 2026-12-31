import { describe, expect, it } from "vitest";
import { sumExpenseCents, parseExpenseCents, MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { testCents as c } from "@/test/money";

describe("parseExpenseCents", () => {
  it("accepts [0, MAX] under allow policy", () => {
    expect(parseExpenseCents(0, "allow")).toEqual({ ok: true, value: 0 });
    expect(parseExpenseCents(MAX_EXPENSE_CENTS, "allow")).toEqual({
      ok: true,
      value: MAX_EXPENSE_CENTS,
    });
  });

  it("rejects zero under positive policy", () => {
    expect(parseExpenseCents(0, "positive").ok).toBe(false);
    expect(parseExpenseCents(1, "positive")).toEqual({ ok: true, value: 1 });
  });

  it("rejects above the cap and below zero", () => {
    expect(parseExpenseCents(MAX_EXPENSE_CENTS + 1, "allow").ok).toBe(false);
    expect(parseExpenseCents(-1, "allow").ok).toBe(false);
    expect(parseExpenseCents(1.5, "allow").ok).toBe(false);
    expect(parseExpenseCents("1" as unknown, "allow").ok).toBe(false);
  });
});

describe("sumExpenseCents", () => {
  it("sums exactly", () => {
    expect(sumExpenseCents([c(1), c(2), c(3)])).toEqual({ ok: true, value: 6 });
  });

  it("rejects a derived sum above the cap", () => {
    expect(sumExpenseCents([c(MAX_EXPENSE_CENTS), c(1)]).ok).toBe(false);
  });
});
