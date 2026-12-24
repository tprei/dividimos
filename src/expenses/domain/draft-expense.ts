import type { ExpenseType } from "@/ledger/domain/expense-record";

export interface ExpenseDraft {
  id: string;
  groupId: string;
  creatorId: string;
  title: string;
  merchantName?: string | null;
  expenseType: ExpenseType;
  totalAmount: number;
  serviceFeePercent: number;
  serviceFeeBasisPoints: number;
  fixedFees: number;
  createdAt: string;
  updatedAt: string;
}

export interface DraftItem {
  id: string;
  expenseId: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalPriceCents: number;
  icon?: string;
  createdAt: string;
}

export interface DraftPayer {
  expenseId: string;
  userId: string;
  amountCents: number;
}
