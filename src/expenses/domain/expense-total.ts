import type { DraftHeader, DraftItem, ExpenseDraft } from "@/expenses/domain/expense-draft";
import { computeServiceFeeCents } from "@/shared/kernel/service-fee";

export function itemsTotalCents(items: readonly Pick<DraftItem, "totalPriceCents">[]): number {
  return items.reduce((sum, item) => sum + item.totalPriceCents, 0);
}

export function serviceFeeCentsOf(itemsCents: number, basisPoints: number): number {
  const fee = computeServiceFeeCents(itemsCents, basisPoints);
  return fee.ok ? fee.value : 0;
}

export function totalWithFeesCents(
  itemsCents: number,
  fees: Pick<DraftHeader, "serviceFeeBasisPoints" | "fixedFees">,
): number {
  return itemsCents + serviceFeeCentsOf(itemsCents, fees.serviceFeeBasisPoints) + fees.fixedFees;
}

export function draftTotalCents(
  draft: Pick<ExpenseDraft, "totalAmountInput"> & { expense: DraftHeader | null; items: readonly DraftItem[] },
): number {
  const { expense, items, totalAmountInput } = draft;
  if (!expense) return 0;
  if (expense.expenseType === "single_amount") return totalAmountInput;
  return totalWithFeesCents(itemsTotalCents(items), expense);
}
