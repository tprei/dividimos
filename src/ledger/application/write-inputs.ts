import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";

export type AppendNewExpenseInput = {
  groupId: string;
  expenseId: string;
  clientId: string;
  header: ExpenseHeader;
  payload: ExpensePayload;
  assignmentRoomId: string | null;
  receiptAccessKey: string | null;
};

export type AppendExpenseEditInput = {
  expenseId: string;
  groupId: string;
  expectedVersionNo: number;
  header: ExpenseHeader;
  payload: ExpensePayload;
};

export type AppendExpenseDeletionInput = {
  expenseId: string;
  groupId: string;
};

export type AppendExpenseRestoreInput = {
  expenseId: string;
  groupId: string;
};

export type AppendSettlementInput = {
  groupId: string;
  settlementId: string;
  operationId: string;
  fromKind: "user" | "guest";
  fromId: string;
  toUserId: string;
  amountCents: number;
  allowOverpay: boolean;
  billExpenseId?: string;
};

export type AppendSettlementVoidInput = {
  groupId: string;
  settlementId: string;
};
