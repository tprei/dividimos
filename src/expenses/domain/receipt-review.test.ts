import { describe, expect, it } from "vitest";
import type { ReceiptAdjustment, ScannedReceipt } from "./receipt";
import {
  asksServiceRate,
  newAdjustment,
  receiptDifference,
  reviewAdjustments,
  reviewRows,
  reviewTotals,
  type ReviewAdjustment,
} from "./receipt-review";
import { scannedReceipt } from "@/test/receipt-fixtures";

const voucher: ReceiptAdjustment = {
  label: "Voucher/promo code",
  kind: "discount",
  amountCents: 2500,
  percentBasisPoints: 0,
};
const serviceInReais: ReceiptAdjustment = {
  label: "Service fee",
  kind: "service_fee",
  amountCents: 199,
  percentBasisPoints: 0,
};

function receipt(itemsCents: readonly number[], rest: Partial<ScannedReceipt>): ScannedReceipt {
  return scannedReceipt({
    merchant: "Keeta",
    items: itemsCents.map((cents, index) => ({
      description: `Prato ${index}`,
      quantity: 1,
      unitPriceCents: cents,
      totalCents: cents,
    })),
    totalCents: 0,
    ...rest,
  });
}

const totalsOf = (scanned: ScannedReceipt, adjustments: readonly ReviewAdjustment[], serviceFee = "0") =>
  reviewTotals(reviewRows(scanned), adjustments, { serviceFee, occurredOn: "2026-12-29" });

const DISHES = [4500, 4500, 3999, 4999];

describe("receipt review with fees and discounts", () => {
  it("adds the Keeta receipt up to its printed total", () => {
    const keeta = receipt(DISHES, {
      printedSubtotalCents: 17998,
      adjustments: [voucher, serviceInReais],
      totalCents: 15697,
    });
    const totals = totalsOf(keeta, reviewAdjustments(keeta));

    expect(totals).toMatchObject({ subtotalCents: 17998, totalCents: 15697, problem: null, valid: true });
    expect(receiptDifference(keeta, totals)).toBeNull();
  });

  it("charges the service on the items before the discount", () => {
    const rodizio = receipt([17980, 1600], {
      adjustments: [
        { label: "Serviço 12%", kind: "service_fee", amountCents: 2350, percentBasisPoints: 1200 },
        { label: "Cortesia", kind: "discount", amountCents: 8990, percentBasisPoints: 0 },
      ],
      totalCents: 12940,
    });
    const adjustments = reviewAdjustments(rodizio);

    expect(adjustments.map(({ label }) => label)).toEqual(["Cortesia"]);
    expect(totalsOf(rodizio, adjustments, "12")).toMatchObject({
      serviceFeeCents: 2350,
      totalCents: 12940,
      valid: true,
    });
  });

  it("points at the items when a dish is missing, and charges it to nobody", () => {
    const hiddenDish = receipt([2990, 4290], {
      printedSubtotalCents: 10480,
      adjustments: [
        { label: "Taxa de entrega", kind: "delivery_fee", amountCents: 500, percentBasisPoints: 0 },
        { label: "Cupom", kind: "discount", amountCents: 1200, percentBasisPoints: 0 },
      ],
      totalCents: 9780,
    });
    const totals = totalsOf(hiddenDish, reviewAdjustments(hiddenDish));

    expect(totals).toMatchObject({ totalCents: 6580, valid: true });
    expect(receiptDifference(hiddenDish, totals)).toEqual({ cents: 3200, lookFirst: "items" });
  });

  it("works the difference out again after each line the person adds", () => {
    const unread = receipt(DISHES, { totalCents: 15697 });
    const differenceWith = (adjustments: readonly ReviewAdjustment[]) =>
      receiptDifference(unread, totalsOf(unread, adjustments));
    const discount = newAdjustment([], "discount", 2500);
    const fee = newAdjustment([discount], "other_fee", 199);

    expect(differenceWith([])).toEqual({ cents: -2301, lookFirst: "adjustments" });
    expect(differenceWith([discount])).toEqual({ cents: 199, lookFirst: "items" });
    expect(differenceWith([discount, fee])).toBeNull();
    expect([discount.id, fee.id]).toEqual([0, 1]);
  });

  it("looks at fees and discounts first when the items match the printed subtotal", () => {
    const itemsMatch = receipt(DISHES, { printedSubtotalCents: 17998, totalCents: 18197 });

    expect(receiptDifference(itemsMatch, totalsOf(itemsMatch, []))).toEqual({ cents: 199, lookFirst: "adjustments" });
  });

  it("shows no difference when the total could not be read", () => {
    const noTotal = receipt(DISHES, { totalCents: 0 });

    expect(receiptDifference(noTotal, totalsOf(noTotal, []))).toBeNull();
  });

  it.each([
    ["a discount equal to the items, with a fee left to pay", "179,98", "1,99", null, 199, true],
    ["a discount one cent above the items", "179,99", "1,99", "discount_above_items", 198, false],
    ["a discount that leaves nothing to pay", "179,98", null, "nothing_left", 0, false],
    ["a discount without an amount yet", "", "1,99", null, 18197, false],
  ])("checks %s", (_, discountText, feeText, problem, totalCents, valid) => {
    const adjustments: ReviewAdjustment[] = [
      { id: 0, label: "Cupom", kind: "discount", amountText: discountText },
      ...(feeText === null ? [] : [{ id: 1, label: "Entrega", kind: "delivery_fee" as const, amountText: feeText }]),
    ];

    expect(totalsOf(receipt(DISHES, {}), adjustments)).toMatchObject({ problem, totalCents, valid });
  });

  it.each([
    ["printed as a percentage", [{ ...serviceInReais, percentBasisPoints: 1000 }], true],
    ["printed only in reais", [voucher, serviceInReais], false],
    ["not printed", [voucher], true],
  ])("asks for the service percentage when the service is %s: %#", (_, adjustments, asks) => {
    expect(asksServiceRate({ adjustments })).toBe(asks);
  });
});
