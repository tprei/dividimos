import {
  structureIssue,
  contractIssue,
  SOURCE_ITEM_KEYS,
  type ExpenseDecodeIssue,
} from "@/expenses/domain/captured-parts";
import {
  type CompleteExpenseMoney,
  type ExpenseMoneyInput,
  validateExpenseMoney,
} from "@/expenses/domain/expense-money";
import { deepFreeze } from "@/shared/kernel/deep-freeze";
import { ZERO_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { countCodePoints } from "@/shared/kernel/code-points";
import { MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS } from "@/ledger/domain/expense-limits";
import type { ValidationResult } from "@/shared/kernel/result";
import { JsonObject } from "@/shared/kernel/wire";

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
  "items",
] as const;

/** Checks the exact keys and the cent arithmetic. It never fills in a missing quantity, price, fee or total. */
export function decodeReceiptExpenseResult(
  input: unknown,
): ValidationResult<DecodedReceiptExpense, ExpenseDecodeIssue> {
  const source = "ocr";
  const parsed = JsonObject.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issue: structureIssue(source, [], "null") };
  }
  const raw = parsed.data;
  const rootKeys = Object.keys(raw);
  for (const key of RECEIPT_ROOT_KEYS) {
    if (!(key in raw)) {
      return { ok: false, issue: structureIssue(source, [key], "missing_key") };
    }
  }
  if (rootKeys.length !== RECEIPT_ROOT_KEYS.length) {
    return { ok: false, issue: structureIssue(source, [], "unknown_key") };
  }

  const merchantNameRaw = raw.merchantName;
  if (merchantNameRaw !== null) {
    if (typeof merchantNameRaw !== "string" || merchantNameRaw.trim().length === 0) {
      return { ok: false, issue: contractIssue(source, "metadata") };
    }
    if (countCodePoints(merchantNameRaw) > MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS) {
      return { ok: false, issue: contractIssue(source, "metadata") };
    }
  }
  const merchantName: string | null = merchantNameRaw;

  const expenseType = raw.expenseType;
  if (expenseType !== "single_amount" && expenseType !== "itemized") {
    return { ok: false, issue: contractIssue(source, "expense_type") };
  }

  if (!Array.isArray(raw.items)) {
    return { ok: false, issue: structureIssue(source, ["items"], "wrong_type") };
  }
  const canonicalItems: unknown[] = [];
  for (let i = 0; i < raw.items.length; i += 1) {
    const parsedItem = JsonObject.safeParse(raw.items[i]);
    if (!parsedItem.success) {
      return { ok: false, issue: structureIssue(source, ["items", i], "wrong_type") };
    }
    const item = parsedItem.data;
    const itemKeys = Object.keys(item);
    if (itemKeys.length !== SOURCE_ITEM_KEYS.length || !SOURCE_ITEM_KEYS.every((k) => k in item)) {
      return {
        ok: false,
        issue: structureIssue(
          source,
          ["items", i],
          itemKeys.length > SOURCE_ITEM_KEYS.length ? "unknown_key" : "missing_key",
        ),
      };
    }
    canonicalItems.push({
      description: item.description,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalCents,
    });
  }

  const moneyInput: ExpenseMoneyInput = {
    expenseType,
    totalAmountCents: raw.totalAmountCents,
    serviceFeeBasisPoints: raw.serviceFeeBasisPoints,
    fixedFeesCents: raw.fixedFeesCents,
    discountCents: ZERO_EXPENSE_CENTS,
    items: canonicalItems,
  };
  const moneyResult = validateExpenseMoney(moneyInput, "scan_review");
  if (!moneyResult.ok) {
    return { ok: false, issue: moneyResult.issue };
  }

  const result: DecodedReceiptExpense = {
    source,
    merchantName,
    money: moneyResult.value,
  };
  deepFreeze(result);
  return { ok: true, value: result };
}
