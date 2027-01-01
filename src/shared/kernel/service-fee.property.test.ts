import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeServiceFeeCents, MAX_SERVICE_FEE_BASIS_POINTS } from "@/shared/kernel/service-fee";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { propertyConfig } from "@/test/property";
import { okValue } from "@/test/result";

const cents = fc.integer({ min: 0, max: MAX_EXPENSE_CENTS as number });
const basisPoints = fc.integer({ min: 0, max: MAX_SERVICE_FEE_BASIS_POINTS as number });

describe("computeServiceFeeCents", () => {
  it("rounds half up exactly as the SQL does", () => {
    fc.assert(
      fc.property(cents, basisPoints, (subtotal, rate) => {
        const fee = okValue(computeServiceFeeCents(subtotal, rate));
        const reference = (BigInt(subtotal) * BigInt(rate) + BigInt(5000)) / BigInt(10_000);
        expect(fee as number).toBe(Number(reference));
      }),
      propertyConfig(500),
    );
  });

  it("never decreases when the subtotal or the rate grows", () => {
    fc.assert(
      fc.property(cents, cents, basisPoints, basisPoints, (a, b, lowRate, highRate) => {
        const [smaller, larger] = a <= b ? [a, b] : [b, a];
        const [low, high] = lowRate <= highRate ? [lowRate, highRate] : [highRate, lowRate];

        expect(okValue(computeServiceFeeCents(larger, low)) as number).toBeGreaterThanOrEqual(
          okValue(computeServiceFeeCents(smaller, low)) as number,
        );
        expect(okValue(computeServiceFeeCents(smaller, high)) as number).toBeGreaterThanOrEqual(
          okValue(computeServiceFeeCents(smaller, low)) as number,
        );
      }),
      propertyConfig(500),
    );
  });
});
