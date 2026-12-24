import type { ExpenseType } from "@/ledger/domain/expense-record";

export interface Expense {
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

export interface ExpenseItem {
  id: string;
  expenseId: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalPriceCents: number;
  icon?: string;
  createdAt: string;
}

export interface ExpensePayer {
  expenseId: string;
  userId: string;
  amountCents: number;
}
