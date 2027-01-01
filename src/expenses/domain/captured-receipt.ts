import {
  decodeSourceExpenseType,
  decodeSourceItems,
  decodeSourceMerchantName,
  decodeSourceRoot,
  type ExpenseDecodeIssue,
} from "@/expenses/domain/captured-parts";
import {
  type CompleteExpenseMoney,
  type ExpenseMoneyInput,
  validateExpenseMoney,
} from "@/expenses/domain/expense-money";
import { deepFreeze } from "@/shared/kernel/deep-freeze";
import type { ValidationResult } from "@/shared/kernel/result";

/** A receipt the model read. Unlike a message or a recording, its total and fees must already add up. */
export type DecodedReceiptExpense = Readonly<{
  source: "ocr";
  merchantName: string | null;
  money: CompleteExpenseMoney;
}>;

const RECEIPT_ROOT_KEYS = [
  "merchantName",
  "expenseType",
  "totalAmountCents",
  "serviceFeeBasisPoints",
  "fixedFeesCents",
  "discountCents",
  "items",
] as const;

/** Checks the exact keys and the cent arithmetic. It never fills in a missing quantity, price, fee or total. */
export function decodeReceiptExpenseResult(
  input: unknown,
): ValidationResult<DecodedReceiptExpense, ExpenseDecodeIssue> {
  const source = "ocr";
  const root = decodeSourceRoot(input, source, RECEIPT_ROOT_KEYS);
  if (!root.ok) return root;
  const raw = root.value;
  const merchantName = decodeSourceMerchantName(raw.merchantName, source);
  if (!merchantName.ok) return merchantName;
  const expenseType = decodeSourceExpenseType(raw.expenseType, source);
  if (!expenseType.ok) return expenseType;
  const items = decodeSourceItems(raw.items, source);
  if (!items.ok) return items;

  const moneyInput: ExpenseMoneyInput = {
    expenseType: expenseType.value,
    totalAmountCents: raw.totalAmountCents,
    serviceFeeBasisPoints: raw.serviceFeeBasisPoints,
    fixedFeesCents: raw.fixedFeesCents,
    discountCents: raw.discountCents,
    items: items.value,
  };
  const money = validateExpenseMoney(moneyInput, "scan_review");
  if (!money.ok) return money;

  const result: DecodedReceiptExpense = { source, merchantName: merchantName.value, money: money.value };
  deepFreeze(result);
  return { ok: true, value: result };
}
