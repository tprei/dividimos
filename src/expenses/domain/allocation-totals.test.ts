import { describe, expect, it } from "vitest";
import { validateActivationAllocationTotals } from "./allocation-totals";
import { testCents as c } from "@/test/money";

describe("validateActivationAllocationTotals", () => {
  const total = c(100);

  it("requires exact share and payer sums", () => {
    expect(
      validateActivationAllocationTotals({
        totalAmountCents: total,
        userShareCents: [c(60), c(40)],
        guestShareCents: [],
        payerCents: [c(100)],
      }).ok,
    ).toBe(true);
  });

  it("rejects a one-cent share delta with no tolerance", () => {
    expect(
      validateActivationAllocationTotals({
        totalAmountCents: total,
        userShareCents: [c(60), c(39)],
        guestShareCents: [],
        payerCents: [c(100)],
      }),
    ).toEqual({ ok: false, issue: { code: "share_total_mismatch" } });
  });

  it("rejects a one-cent payer delta with no tolerance", () => {
    expect(
      validateActivationAllocationTotals({
        totalAmountCents: total,
        userShareCents: [c(100)],
        guestShareCents: [],
        payerCents: [c(99)],
      }),
    ).toEqual({ ok: false, issue: { code: "payer_total_mismatch" } });
  });
});
