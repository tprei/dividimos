import type { ParticipantKind } from "@/ledger/domain/balances";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import type { HandedBack } from "@/ledger/domain/refund-bill";

export interface PaymentRecord {
  id: string;
  expenseId: string | null;
  fromId: string;
  toUserId: string;
  amountCents: number;
  createdAt: string;
}

/** A payment being corrected down to `keptCents`. Zero undoes it. */
export interface PaymentChange {
  paymentId: string;
  keptCents: number;
}

/** What somebody agreed to correct, after reading who gets how much back. */
export interface AgreedCorrections {
  changes: readonly PaymentChange[];
  /** What goes back to guests beyond the payments corrected, on a refund bill. */
  handedBack: readonly HandedBack[];
  /** The numbers they read, so an answer to other numbers is never taken for a repeat of this one. */
  shown: string;
  /** Whether the same people still get the same money back on this ledger. When not, the person has to be asked again. */
  holdOn: (state: GroupLedgerState) => boolean;
}

export type SettlementStatus = "confirmed" | "voided";

export interface Settlement {
  id: string;
  operationId: string;
  groupId: string;
  fromKind: ParticipantKind;
  fromId: string;
  toUserId: string;
  amountCents: number;
  status: SettlementStatus;
  createdBy: string;
  createdAt: string;
  confirmedAt: string | null;
  voidedAt: string | null;
  voidedBy: string | null;
}
