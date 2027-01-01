import {
  decodeSourceExpenseType,
  decodeSourceItems,
  decodeSourceMerchantName,
  decodeSourceParticipants,
  decodeSourceRoot,
  decodeSourceTitle,
  type SourceParticipantMatch,
  type ExpenseDecodeIssue,
} from "@/expenses/domain/captured-parts";
import {
  type UntrustedParsedExpenseMoney,
  type ExpenseMoneyInput,
  validateExpenseMoney,
} from "@/expenses/domain/expense-money";
import { deepFreeze } from "@/shared/kernel/deep-freeze";
import { ZERO_EXPENSE_CENTS } from "@/shared/kernel/cents";
import type { ValidationResult } from "@/shared/kernel/result";
import { ZERO_SERVICE_FEE_BASIS_POINTS } from "@/shared/kernel/service-fee";

export type DecodedVoiceExpense<M extends UntrustedParsedExpenseMoney> = Readonly<{
  source: "voice";
  title: string;
  merchantName: string | null;
  participants: readonly SourceParticipantMatch[];
  money: M;
}>;

const VOICE_ROOT_KEYS = ["title", "amountCents", "expenseType", "items", "participants", "merchantName"] as const;

/**
 * Decode a raw voice provider result. It checks amounts like chat does, but
 * voice has no confidence, payer, or split fields - it exposes no confirm/
 * store callback for a low-confidence or ambiguous result at all.
 */
export function decodeVoiceExpenseResult(
  input: unknown,
): ValidationResult<DecodedVoiceExpense<UntrustedParsedExpenseMoney>, ExpenseDecodeIssue> {
  const root = decodeSourceRoot(input, "voice", VOICE_ROOT_KEYS);
  if (!root.ok) return root;
  const raw = root.value;
  const title = decodeSourceTitle(raw.title, "voice");
  if (!title.ok) return title;
  const merchantName = decodeSourceMerchantName(raw.merchantName, "voice");
  if (!merchantName.ok) return merchantName;
  const expenseType = decodeSourceExpenseType(raw.expenseType, "voice");
  if (!expenseType.ok) return expenseType;
  const items = decodeSourceItems(raw.items, "voice");
  if (!items.ok) return items;
  const participants = decodeSourceParticipants(raw.participants, "voice");
  if (!participants.ok) return participants;

  const moneyInput: ExpenseMoneyInput = {
    expenseType: expenseType.value,
    totalAmountCents: raw.amountCents,
    serviceFeeBasisPoints: ZERO_SERVICE_FEE_BASIS_POINTS,
    fixedFeesCents: ZERO_EXPENSE_CENTS,
    discountCents: ZERO_EXPENSE_CENTS,
    items: items.value,
  };
  const money = validateExpenseMoney(moneyInput, "source_parse");
  if (!money.ok) return money;

  const result: DecodedVoiceExpense<UntrustedParsedExpenseMoney> = {
    source: "voice",
    title: title.value,
    merchantName: merchantName.value,
    participants: participants.value,
    money: money.value,
  };
  deepFreeze(result);
  return { ok: true, value: result };
}
