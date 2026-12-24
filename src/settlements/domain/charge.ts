import type { PageCursor } from "@/shared/kernel/page";

export type ChargeStatus = "pending" | "received";

interface ChargeBase {
  id: string;
  userId: string;
  status: ChargeStatus;
  createdAt: string;
  confirmedAt: string | null;
}

export interface OpenCharge extends ChargeBase {
  locked: false;
  amountCents: number;
  description: string | null;
}

/** Listed, but its value is sealed under a key this device does not hold. */
export interface LockedCharge extends ChargeBase {
  locked: true;
}

export type Charge = OpenCharge | LockedCharge;

/** Envelope returned by the cursored charge history read. */
export interface ChargePage {
  charges: Charge[];
  nextCursor: PageCursor | null;
  complete: boolean;
  total: number;
  receivedCount: number;
}
