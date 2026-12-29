import type { ClaimMode } from "@/expenses/domain/claim-mode";
import type { ItemIcon } from "@/expenses/domain/item-icons";

/**
 * A single line item parsed from a receipt.
 * All monetary values are in integer centavos.
 */
export interface ReceiptItem {
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  icon?: ItemIcon;
  splitMode?: ClaimMode;
}

export const RECEIPT_ADJUSTMENT_KINDS = [
  "discount",
  "service_fee",
  "delivery_fee",
  "cover",
  "tip",
  "other_fee",
] as const;

export type ReceiptAdjustmentKind = (typeof RECEIPT_ADJUSTMENT_KINDS)[number];

/** A printed line that adds to the bill or takes from it. */
export interface ReceiptAdjustment {
  /** As printed. */
  label: string;
  kind: ReceiptAdjustmentKind;
  /** Always positive. The kind decides the sign. */
  amountCents: number;
  /** Zero when no percentage is printed. */
  percentBasisPoints: number;
}

/** What the model read on a receipt. Percentages are already integer basis points. */
export interface ScannedReceipt {
  merchant: string | null;
  items: ReceiptItem[];
  /** Zero when it is not printed. */
  printedSubtotalCents: number;
  adjustments: ReceiptAdjustment[];
  /** As printed. Zero when it cannot be read. */
  totalCents: number;
}
