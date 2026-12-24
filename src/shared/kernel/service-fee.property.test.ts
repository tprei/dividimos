import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeServiceFeeCents, MAX_SERVICE_FEE_BASIS_POINTS } from "@/shared/kernel/service-fee";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { propertyConfig } from "@/test/property";

const cents = fc.integer({ min: 0, max: MAX_EXPENSE_CENTS as number });
const basisPoints = fc.integer({ min: 0, max: MAX_SERVICE_FEE_BASIS_POINTS as number });

function unwrap<T>(result: { ok: true; value: T } | { ok: false; issue: unknown }): T {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.issue)}`);
  }
  return result.value;
}

describe("computeServiceFeeCents", () => {
  it("rounds half up exactly as the SQL does", () => {
    fc.assert(
      fc.property(cents, basisPoints, (subtotal, rate) => {
        const fee = unwrap(computeServiceFeeCents(subtotal, rate));
        const reference =
          (BigInt(subtotal) * BigInt(rate) + BigInt(5000)) / BigInt(10_000);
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

        expect(unwrap(computeServiceFeeCents(larger, low)) as number).toBeGreaterThanOrEqual(
          unwrap(computeServiceFeeCents(smaller, low)) as number,
        );
        expect(unwrap(computeServiceFeeCents(smaller, high)) as number).toBeGreaterThanOrEqual(
          unwrap(computeServiceFeeCents(smaller, low)) as number,
        );
      }),
      propertyConfig(500),
    );
  });
});
