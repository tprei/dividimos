import { describe, expect, it } from "vitest";
import { validateActivationAllocationTotals } from "./allocation-totals";
import { parseExpenseCents, type ExpenseCents } from "@/shared/kernel/cents";
// Local helpers: tests obtain branded values only through the parsers, the way
// production code must. `c`/`bp` assume a valid literal and unwrap the result.
function c(value: number): ExpenseCents {
  const r = parseExpenseCents(value, "allow");
  if (!r.ok) throw new Error(`test fixture: invalid cents ${value}`);
  return r.value;
}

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
