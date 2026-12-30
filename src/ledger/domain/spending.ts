import type { Person } from "@/people/domain/person";

export interface GroupGuest {
  id: string;
  displayName: string;
  /** Of the active bills that list them, the one that changed last. */
  expenseId: string;
  billCount: number;
  /** On the bill the group recorded last, so they come along to the next one. */
  onLastBill?: true;
}

/** Somebody claimed them, or no active bill lists them any more. */
export interface FormerGuest {
  id: string;
  displayName: string;
  claimedBy?: string;
}

export type GroupSpendingRow =
  | {
      kind: "user";
      participantId: string;
      user: Person;
      shareCents: number;
      paidCents: number;
    }
  | {
      kind: "guest";
      participantId: string;
      displayName: string;
      shareCents: number;
      paidCents: number;
    };

export interface GroupSpending {
  totalCents: number;
  expenseCount: number;
  participants: GroupSpendingRow[];
}

export interface SharedBillRef {
  id: string;
  createdAt: string;
}

export interface SharedSpending {
  expenseCount: number;
  totalCents: number;
  myShareCents: number;
  theirShareCents: number;
  lastBills: SharedBillRef[];
}
