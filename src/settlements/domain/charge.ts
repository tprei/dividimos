import type { PageCursor } from "@/shared/kernel/page";

export type VendorChargeStatus = "pending" | "received";

interface VendorChargeBase {
  id: string;
  userId: string;
  status: VendorChargeStatus;
  createdAt: string;
  confirmedAt: string | null;
}

export interface OpenVendorCharge extends VendorChargeBase {
  locked: false;
  amountCents: number;
  description: string | null;
}

/** Listed, but its value is sealed under a key this device does not hold. */
export interface LockedVendorCharge extends VendorChargeBase {
  locked: true;
}

export type VendorCharge = OpenVendorCharge | LockedVendorCharge;

/** Envelope returned by the cursored charge history read. */
export interface ChargePage {
  charges: VendorCharge[];
  nextCursor: PageCursor | null;
  complete: boolean;
  total: number;
  receivedCount: number;
}
