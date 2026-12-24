import { describe, expect, it } from "vitest";
import {
  parseAllocationPercentText,
  parseExpenseCentsText,
  parseServiceFeeBasisPointsText,
} from "@/shared/kernel/decimal-text";

describe("parseExpenseCentsText", () => {
  it("plain_decimal accepts comma and dot separators", () => {
    expect(parseExpenseCentsText("99,99", { format: "plain_decimal", zeroPolicy: "allow" })).toEqual({
      ok: true,
      value: 9999,
    });
    expect(parseExpenseCentsText("99.99", { format: "plain_decimal", zeroPolicy: "allow" })).toEqual({
      ok: true,
      value: 9999,
    });
    expect(parseExpenseCentsText("100", { format: "plain_decimal", zeroPolicy: "allow" })).toEqual({
      ok: true,
      value: 10000,
    });
    expect(parseExpenseCentsText("1,5", { format: "plain_decimal", zeroPolicy: "allow" })).toEqual({
      ok: true,
      value: 150,
    });
  });

  it("rejects empty, signs, whitespace, wrong shape", () => {
    const opt = { format: "plain_decimal" as const, zeroPolicy: "allow" as const };
    expect(parseExpenseCentsText("", opt)).toEqual({ ok: false, issue: { code: "required" } });
    expect(parseExpenseCentsText("-5", opt).ok).toBe(false);
    expect(parseExpenseCentsText(" 5", opt).ok).toBe(false);
    expect(parseExpenseCentsText("abc", opt).ok).toBe(false);
  });

  it("classifies excess fractional digits as excess_precision", () => {
    const opt = { format: "plain_decimal" as const, zeroPolicy: "allow" as const };
    expect(parseExpenseCentsText("1,234", opt)).toEqual({
      ok: false,
      issue: { code: "excess_precision" },
    });
  });

  it("enforces zeroPolicy and the expense cap", () => {
    expect(parseExpenseCentsText("0", { format: "plain_decimal", zeroPolicy: "positive" })).toEqual({
      ok: false,
      issue: { code: "out_of_range" },
    });
    expect(parseExpenseCentsText("999999.99", { format: "plain_decimal", zeroPolicy: "allow" })).toEqual({
      ok: true,
      value: 99_999_999,
    });
    expect(parseExpenseCentsText("1000000", { format: "plain_decimal", zeroPolicy: "allow" })).toEqual({
      ok: false,
      issue: { code: "out_of_range" },
    });
  });
});

describe("parseServiceFeeBasisPointsText", () => {
  it("converts percent text exactly to basis points", () => {
    expect(parseServiceFeeBasisPointsText("10")).toEqual({ ok: true, value: 1000 });
    expect(parseServiceFeeBasisPointsText("10,55")).toEqual({ ok: true, value: 1055 });
    expect(parseServiceFeeBasisPointsText("10,5")).toEqual({ ok: true, value: 1050 });
    expect(parseServiceFeeBasisPointsText("0,01")).toEqual({ ok: true, value: 1 });
    expect(parseServiceFeeBasisPointsText("100")).toEqual({ ok: true, value: 10_000 });
  });

  it("rejects over-100% and excess precision", () => {
    expect(parseServiceFeeBasisPointsText("100,01")).toEqual({
      ok: false,
      issue: { code: "out_of_range" },
    });
    expect(parseServiceFeeBasisPointsText("10,555")).toEqual({
      ok: false,
      issue: { code: "excess_precision" },
    });
  });
});

describe("parseAllocationPercentText", () => {
  it("returns AllocationBasisPoints in [0, 10_000]", () => {
    expect(parseAllocationPercentText("33,33")).toEqual({ ok: true, value: 3333 });
    expect(parseAllocationPercentText("66,67")).toEqual({ ok: true, value: 6667 });
  });
});
