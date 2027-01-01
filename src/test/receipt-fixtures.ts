import type { SpokenExpense, TypedExpense } from "@/expenses/domain/parsed-expense";
import type { ScannedReceipt } from "@/expenses/domain/receipt";

export function spokenExpense(fields: Partial<SpokenExpense> = {}): SpokenExpense {
  return {
    title: "Uber",
    amountCents: 2500,
    expenseType: "single_amount",
    items: [],
    participants: [],
    merchantName: null,
    ...fields,
  };
}

export function typedExpense(fields: Partial<TypedExpense> = {}): TypedExpense {
  return {
    title: "Uber",
    amountCents: 2500,
    expenseType: "single_amount",
    splitType: "equal",
    allocations: [],
    items: [],
    participants: [],
    payerHandle: "SELF",
    merchantName: null,
    confidence: "high",
    ...fields,
  };
}

export function scannedReceipt(fields: Partial<ScannedReceipt> = {}): ScannedReceipt {
  const items = fields.items ?? [];
  return {
    merchant: null,
    items,
    printedSubtotalCents: 0,
    adjustments: [],
    totalCents: items.reduce((sum, item) => sum + item.totalCents, 0),
    ...fields,
  };
}
