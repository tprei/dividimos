import { describe, expect, it } from "vitest";
import { parseServiceFeeInput } from "./service-fee-input";

describe("parseServiceFeeInput", () => {
  it("reads an emptied field as no fee", () => {
    expect(parseServiceFeeInput("")).toEqual({ ok: true, value: 0 });
  });

  it("does not complain in the middle of typing 10,5", () => {
    expect(parseServiceFeeInput("10,")).toEqual({ ok: true, value: 1000 });
    expect(parseServiceFeeInput("10,5")).toEqual({ ok: true, value: 1050 });
  });

  it("refuses more than the whole bill", () => {
    expect(parseServiceFeeInput("120").ok).toBe(false);
  });
});
