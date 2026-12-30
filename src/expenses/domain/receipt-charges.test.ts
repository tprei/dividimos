import { describe, expect, it } from "vitest";
import type { ReceiptAdjustment, ReceiptAdjustmentKind } from "./receipt";
import { receiptCharges } from "./receipt-charges";

const line = (kind: ReceiptAdjustmentKind, amountCents: number, percentBasisPoints = 0): ReceiptAdjustment => ({
  label: kind,
  kind,
  amountCents,
  percentBasisPoints,
});

describe("receiptCharges", () => {
  it.each([
    ["nothing printed", [], { discountCents: 0, serviceFeeBasisPoints: 0, fixedFeesCents: 0 }],
    [
      "a service fee printed only in reais as a fixed fee",
      [line("discount", 2500), line("service_fee", 199)],
      { discountCents: 2500, serviceFeeBasisPoints: 0, fixedFeesCents: 199 },
    ],
    [
      "a printed percentage as the rate, even when its amount is a cent off",
      [line("service_fee", 1735, 1000), line("cover", 6000)],
      { discountCents: 0, serviceFeeBasisPoints: 1000, fixedFeesCents: 6000 },
    ],
    [
      "every discount and every other fee summed",
      [
        line("discount", 1000),
        line("delivery_fee", 849),
        line("service_fee", 461),
        line("tip", 500),
        line("other_fee", 90),
        line("discount", 2000),
      ],
      { discountCents: 3000, serviceFeeBasisPoints: 0, fixedFeesCents: 1900 },
    ],
    [
      "only the first percentage as the rate",
      [line("service_fee", 99), line("service_fee", 1000, 1000), line("service_fee", 500, 500)],
      { discountCents: 0, serviceFeeBasisPoints: 1000, fixedFeesCents: 599 },
    ],
    [
      "a discount with a percentage as its amount",
      [line("discount", 300, 1000)],
      { discountCents: 300, serviceFeeBasisPoints: 0, fixedFeesCents: 0 },
    ],
  ])("reads %s", (_, adjustments, charges) => {
    expect(receiptCharges(adjustments)).toEqual(charges);
  });
});
