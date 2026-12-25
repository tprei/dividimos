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

/** Structured result from receipt OCR. Fees are already integer basis
 * points/cents at this boundary; no float percent survives
 * past this module. */
export interface ScannedReceipt {
  merchant: string | null;
  items: ReceiptItem[];
  serviceFeeBasisPoints: number;
  fixedFeesCents: number;
  totalCents: number;
}
