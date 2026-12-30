import type { ReceiptAdjustment } from "./receipt";

export interface ReceiptCharges {
  discountCents: number;
  serviceFeeBasisPoints: number;
  fixedFeesCents: number;
}

function sumOf(adjustments: readonly ReceiptAdjustment[]): number {
  return adjustments.reduce((sum, { amountCents }) => sum + amountCents, 0);
}

/** The line whose printed percentage is the service fee of the bill. */
export function serviceRateLine(adjustments: readonly ReceiptAdjustment[]): ReceiptAdjustment | undefined {
  return adjustments.find(({ kind, percentBasisPoints }) => kind === "service_fee" && percentBasisPoints > 0);
}

/** What a bill stores from the printed lines. A service fee printed only in reais is a fixed fee. */
export function receiptCharges(adjustments: readonly ReceiptAdjustment[]): ReceiptCharges {
  const rate = serviceRateLine(adjustments);
  const discounts = adjustments.filter(({ kind }) => kind === "discount");
  const fixedFees = adjustments.filter((line) => line !== rate && line.kind !== "discount");
  return {
    discountCents: sumOf(discounts),
    serviceFeeBasisPoints: rate?.percentBasisPoints ?? 0,
    fixedFeesCents: sumOf(fixedFees),
  };
}
