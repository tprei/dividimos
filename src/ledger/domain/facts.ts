import type {
  ExpenseItemAssignmentPayload,
  ExpensePayerPayload,
  DivisionMethod,
  ExpenseType,
} from "@/ledger/domain/expense-record";

export type ParticipantV1 =
  | { kind: "user"; userId: string }
  | { kind: "guest"; guestId: string; displayName: string };

export type MoneyV1Payer = ExpensePayerPayload;

export type MoneyV1 = {
  v: 1;
  expenseType: ExpenseType;
  totalCents: number;
  participants: ParticipantV1[];
  shares: number[];
  payers: MoneyV1Payer[];
  assignmentRoomId: string | null;
};

export type ContentV1ItemAssignment = ExpenseItemAssignmentPayload;

export type ContentV1Item = {
  description: string;
  quantityMilliunits: number;
  unitPriceCents: number;
  totalPriceCents: number;
  icon: string | null;
};

export type ContentV1 = {
  v: 1;
  title: string;
  merchantName: string | null;
  occurredOn: string;
  serviceFeeBasisPoints: number;
  fixedFeeCents: number;
  items: ContentV1Item[];
  itemAssignments: ContentV1ItemAssignment[] | null;
  splitMethod: DivisionMethod | null;
};

export type ContentV2 = Omit<ContentV1, "v"> & { v: 2; discountCents: number };

export type ExpenseContent = ContentV1 | ContentV2;

export function discountCentsOf(content: ExpenseContent): number {
  return content.v === 2 ? content.discountCents : 0;
}

export type SettlementMoneyV1 = {
  v: 1;
  amountCents: number;
  allowOverpay: boolean;
};

export type SettlementBillV1 = {
  v: 1;
  expenseId: string;
};

export type FactPath = readonly (string | number)[];

export type FactIssue = Readonly<{ code: "invalid_fact"; path: FactPath }>;

export type DecryptedExpenseVersion = {
  kind: "expense_version";
  seq: number;
  groupId: string;
  expenseId: string;
  versionNo: number;
  versionHash?: Uint8Array;
  authorId: string;
  authorGeneration: number;
  epoch: number;
  schemaVersion: number;
  lifecycle: "active" | "deleted";
  participantUserIds: string[];
  guestIds: string[];
  money: MoneyV1 | null;
  moneyJson: string | null;
  signatureValid: boolean;
  createdAt: string;
};

export type DecryptedSettlement = {
  kind: "settlement";
  seq: number;
  groupId: string;
  settlementId: string;
  operationId: string;
  fromKind: "user" | "guest";
  fromId: string;
  toUserId: string;
  authorId: string;
  authorGeneration: number;
  epoch: number;
  schemaVersion: number;
  allowOverpay: boolean;
  money: SettlementMoneyV1 | null;
  signatureValid: boolean;
  createdAt: string;
  billExpenseId?: string;
};

export type DecryptedSettlementVoid = {
  kind: "settlement_void";
  seq: number;
  groupId: string;
  settlementId: string;
  authorId: string;
  authorGeneration: number;
  signatureValid: boolean;
  createdAt: string;
};

export type DecryptedMembership = {
  kind: "membership";
  seq: number;
  groupId: string;
  userId: string;
  change: "invited" | "accepted" | "departed";
  createdAt: string;
};

export type DecryptedGuestClaim = {
  kind: "guest_claim";
  seq: number;
  groupId: string;
  guestId: string;
  userId: string;
  createdAt: string;
};

export type DecryptedFact =
  | DecryptedExpenseVersion
  | DecryptedSettlement
  | DecryptedSettlementVoid
  | DecryptedMembership
  | DecryptedGuestClaim;
