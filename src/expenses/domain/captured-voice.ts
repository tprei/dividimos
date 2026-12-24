import type { SourceParticipantMatch, ExpenseDecodeIssue } from "@/expenses/domain/captured-parts";
import {
  structureIssue,
  contractIssue,
  SOURCE_ITEM_KEYS,
  decodeSourceParticipants,
} from "@/expenses/domain/captured-parts";
import {
  type UntrustedParsedExpenseMoney,
  type ExpenseMoneyInput,
  validateExpenseMoney,
} from "@/expenses/domain/expense-money";
import { deepFreeze } from "@/shared/kernel/deep-freeze";
import { countCodePoints } from "@/shared/kernel/code-points";
import {
  MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS,
  MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS,
} from "@/ledger/domain/expense-limits";
import { ZERO_EXPENSE_CENTS } from "@/shared/kernel/cents";
import type { ValidationResult } from "@/shared/kernel/result";
import { ZERO_SERVICE_FEE_BASIS_POINTS } from "@/shared/kernel/service-fee";
import { JsonObject } from "@/shared/kernel/wire";

export type DecodedVoiceExpense<M extends UntrustedParsedExpenseMoney> =
  Readonly<{
    source: "voice";
    title: string;
    merchantName: string | null;
    participants: readonly SourceParticipantMatch[];
    money: M;
  }>;

const VOICE_ROOT_KEYS = [
  "title",
  "amountCents",
  "expenseType",
  "items",
  "participants",
  "merchantName",
] as const;

/**
 * Decode a raw voice provider result. Same #578/#477 delegation as chat, but
 * voice has no confidence, payer, or split fields - it exposes no confirm/
 * store callback for a low-confidence or ambiguous result at all.
 */
export function decodeVoiceExpenseResult(
  input: unknown,
): ValidationResult<DecodedVoiceExpense<UntrustedParsedExpenseMoney>, ExpenseDecodeIssue> {
  const parsed = JsonObject.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issue: structureIssue("voice", [], "null") };
  }
  const raw = parsed.data;
  const rootKeys = Object.keys(raw);
  for (const key of VOICE_ROOT_KEYS) {
    if (!(key in raw)) {
      return { ok: false, issue: structureIssue("voice", [key], "missing_key") };
    }
  }
  if (rootKeys.length !== VOICE_ROOT_KEYS.length) {
    return { ok: false, issue: structureIssue("voice", [], "unknown_key") };
  }

  const titleRaw = raw.title;
  if (typeof titleRaw !== "string" || titleRaw.trim().length === 0) {
    return { ok: false, issue: contractIssue("voice", "metadata") };
  }
  const title = titleRaw.trim();
  if (countCodePoints(title) > MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS) {
    return { ok: false, issue: contractIssue("voice", "metadata") };
  }

  const merchantNameRaw = raw.merchantName;
  if (merchantNameRaw !== null) {
    if (typeof merchantNameRaw !== "string" || merchantNameRaw.trim().length === 0) {
      return { ok: false, issue: contractIssue("voice", "metadata") };
    }
    if (countCodePoints(merchantNameRaw) > MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS) {
      return { ok: false, issue: contractIssue("voice", "metadata") };
    }
  }
  const merchantName: string | null = merchantNameRaw;

  const expenseType = raw.expenseType;
  if (expenseType !== "single_amount" && expenseType !== "itemized") {
    return { ok: false, issue: contractIssue("voice", "expense_type") };
  }

  if (!Array.isArray(raw.items)) {
    return { ok: false, issue: structureIssue("voice", ["items"], "wrong_type") };
  }
  const canonicalItems: unknown[] = [];
  for (let i = 0; i < raw.items.length; i += 1) {
    const parsedItem = JsonObject.safeParse(raw.items[i]);
    if (!parsedItem.success) {
      return { ok: false, issue: structureIssue("voice", ["items", i], "wrong_type") };
    }
    const item = parsedItem.data;
    const itemKeys = Object.keys(item);
    if (itemKeys.length !== SOURCE_ITEM_KEYS.length || !SOURCE_ITEM_KEYS.every((k) => k in item)) {
      return {
        ok: false,
        issue: structureIssue(
          "voice",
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

  const participantsResult = decodeSourceParticipants(raw.participants, "voice");
  if (!participantsResult.ok) return participantsResult;

  const moneyInput: ExpenseMoneyInput = {
    expenseType,
    totalAmountCents: raw.amountCents,
    serviceFeeBasisPoints: ZERO_SERVICE_FEE_BASIS_POINTS,
    fixedFeesCents: ZERO_EXPENSE_CENTS,
    items: canonicalItems,
  };
  const moneyResult = validateExpenseMoney(moneyInput, "source_parse");
  if (!moneyResult.ok) {
    return { ok: false, issue: moneyResult.issue };
  }

  const result: DecodedVoiceExpense<UntrustedParsedExpenseMoney> = {
    source: "voice",
    title,
    merchantName,
    participants: participantsResult.value,
    money: moneyResult.value,
  };
  deepFreeze(result);
  return { ok: true, value: result };
}
