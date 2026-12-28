import type { ParticipantKind } from "@/ledger/domain/balances";

export interface PaymentRecord {
  id: string;
  expenseId: string | null;
  fromId: string;
  toUserId: string;
  amountCents: number;
  createdAt: string;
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
