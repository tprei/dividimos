import { parseExpenseCents, type ExpenseCents } from "@/shared/kernel/cents";
import { err, type ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import type { ValidationResult } from "@/shared/kernel/result";

export function parseDiscountCents(
  value: unknown,
  itemsCents: number,
): ValidationResult<ExpenseCents, ExpenseMoneyIssue> {
  const discount = parseExpenseCents(value, "allow");
  if (!discount.ok) return discount;
  return discount.value > itemsCents ? err({ code: "discount_exceeds_items" }) : discount;
}
