import type { SourceParticipantMatch, ExpenseDecodeIssue } from "@/expenses/domain/captured-parts";
import {
  contractIssue,
  structureIssue,
  decodeSourceParticipants,
  decodeSourceConfidence,
  SOURCE_ITEM_KEYS,
} from "@/expenses/domain/captured-parts";
import {
  type ExpenseMoneyInput,
  validateExpenseMoney,
  type UntrustedParsedExpenseMoney,
} from "@/expenses/domain/expense-money";
import { deepFreeze } from "@/shared/kernel/deep-freeze";
import { countCodePoints } from "@/shared/kernel/code-points";
import {
  MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS,
  MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS,
} from "@/ledger/domain/expense-limits";
import { type ExpenseCents, parseExpenseCents, ZERO_EXPENSE_CENTS } from "@/shared/kernel/cents";
import type { ValidationResult } from "@/shared/kernel/result";
import { ZERO_SERVICE_FEE_BASIS_POINTS } from "@/shared/kernel/service-fee";
import { JsonObject } from "@/shared/kernel/wire";

/** One participant's exact custom-split share, keyed by handle ("SELF" for the sender). */
export type CanonicalChatAllocation = Readonly<{
  participantHandle: string;
  shareAmountCents: ExpenseCents;
}>;

export type DecodedChatExpense<M extends UntrustedParsedExpenseMoney> =
  Readonly<{
    source: "chat";
    title: string;
    merchantName: string | null;
    participants: readonly SourceParticipantMatch[];
    payerHandle: string | null;
    confidence: "high" | "medium" | "low";
    money: M;
  }> &
    (
      | Readonly<{ splitType: "equal"; allocations: readonly [] }>
      | Readonly<{
          splitType: "custom";
          allocations:
            | readonly []
            | readonly [CanonicalChatAllocation, CanonicalChatAllocation];
        }>
    );

const CHAT_ROOT_KEYS = [
  "title",
  "amountCents",
  "expenseType",
  "splitType",
  "items",
  "participants",
  "payerHandle",
  "merchantName",
  "confidence",
  "allocations",
] as const;
const ALLOCATION_KEYS = ["participantHandle", "shareAmountCents"] as const;

/**
 * Decode the raw `allocations` array. Per #476: `equal` requires a present
 * empty array (else `invalid_source_contract/allocations`). `custom` never
 * rejects — any missing/non-array/wrong-cardinality/malformed-row array
 * collapses to the edit-only empty sentinel `[]`, and only an exactly-two
 * structurally-valid-row array survives as branded allocations.
 */
function decodeChatAllocations(
  rawAllocations: unknown,
  splitType: "equal" | "custom",
): ValidationResult<
  readonly [] | readonly [CanonicalChatAllocation, CanonicalChatAllocation],
  ExpenseDecodeIssue
> {
  if (splitType === "equal") {
    if (!Array.isArray(rawAllocations) || rawAllocations.length !== 0) {
      return { ok: false, issue: contractIssue("chat", "allocations") };
    }
    return { ok: true, value: [] };
  }
  if (!Array.isArray(rawAllocations) || rawAllocations.length !== 2) {
    return { ok: true, value: [] };
  }
  const rows: CanonicalChatAllocation[] = [];
  for (const rawRow of rawAllocations) {
    const parsedRow = JsonObject.safeParse(rawRow);
    if (!parsedRow.success) return { ok: true, value: [] };
    const row = parsedRow.data;
    const keys = Object.keys(row);
    if (keys.length !== ALLOCATION_KEYS.length || !ALLOCATION_KEYS.every((k) => k in row)) {
      return { ok: true, value: [] };
    }
    const handle = row.participantHandle;
    if (typeof handle !== "string" || handle.length === 0) return { ok: true, value: [] };
    const centsResult = parseExpenseCents(row.shareAmountCents, "allow");
    if (!centsResult.ok) return { ok: true, value: [] };
    rows.push({ participantHandle: handle, shareAmountCents: centsResult.value });
  }
  return { ok: true, value: [rows[0], rows[1]] as const };
}

export function decodeChatExpenseResult(
  input: unknown,
): ValidationResult<DecodedChatExpense<UntrustedParsedExpenseMoney>, ExpenseDecodeIssue> {
  const parsed = JsonObject.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issue: structureIssue("chat", [], "null") };
  }
  const raw = parsed.data;
  const rootKeys = Object.keys(raw);
  for (const key of CHAT_ROOT_KEYS) {
    if (!(key in raw)) {
      return { ok: false, issue: structureIssue("chat", [key], "missing_key") };
    }
  }
  if (rootKeys.length !== CHAT_ROOT_KEYS.length) {
    return { ok: false, issue: structureIssue("chat", [], "unknown_key") };
  }

  const titleRaw = raw.title;
  if (typeof titleRaw !== "string" || titleRaw.trim().length === 0) {
    return { ok: false, issue: contractIssue("chat", "metadata") };
  }
  const title = titleRaw.trim();
  if (countCodePoints(title) > MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS) {
    return { ok: false, issue: contractIssue("chat", "metadata") };
  }

  const merchantNameRaw = raw.merchantName;
  if (merchantNameRaw !== null) {
    if (typeof merchantNameRaw !== "string" || merchantNameRaw.trim().length === 0) {
      return { ok: false, issue: contractIssue("chat", "metadata") };
    }
    if (countCodePoints(merchantNameRaw) > MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS) {
      return { ok: false, issue: contractIssue("chat", "metadata") };
    }
  }
  const merchantName: string | null = merchantNameRaw;

  const confidence = decodeSourceConfidence(raw.confidence);
  if (confidence === null) {
    return { ok: false, issue: contractIssue("chat", "metadata") };
  }

  const payerHandleRaw = raw.payerHandle;
  if (payerHandleRaw !== null && (typeof payerHandleRaw !== "string" || payerHandleRaw.length === 0)) {
    return { ok: false, issue: contractIssue("chat", "payer") };
  }
  const payerHandle: string | null = payerHandleRaw;

  const expenseType = raw.expenseType;
  if (expenseType !== "single_amount" && expenseType !== "itemized") {
    return { ok: false, issue: contractIssue("chat", "expense_type") };
  }

  const splitType = raw.splitType;
  if (splitType !== "equal" && splitType !== "custom") {
    return { ok: false, issue: contractIssue("chat", "allocations") };
  }

  if (!Array.isArray(raw.items)) {
    return { ok: false, issue: structureIssue("chat", ["items"], "wrong_type") };
  }
  const canonicalItems: unknown[] = [];
  for (let i = 0; i < raw.items.length; i += 1) {
    const parsedItem = JsonObject.safeParse(raw.items[i]);
    if (!parsedItem.success) {
      return { ok: false, issue: structureIssue("chat", ["items", i], "wrong_type") };
    }
    const item = parsedItem.data;
    const itemKeys = Object.keys(item);
    if (itemKeys.length !== SOURCE_ITEM_KEYS.length || !SOURCE_ITEM_KEYS.every((k) => k in item)) {
      return {
        ok: false,
        issue: structureIssue(
          "chat",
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

  const participantsResult = decodeSourceParticipants(raw.participants, "chat");
  if (!participantsResult.ok) return participantsResult;

  const allocationsResult = decodeChatAllocations(raw.allocations, splitType);
  if (!allocationsResult.ok) return allocationsResult;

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

  const base = {
    source: "chat" as const,
    title,
    merchantName,
    participants: participantsResult.value,
    payerHandle,
    confidence,
    money: moneyResult.value,
  };
  const result: DecodedChatExpense<UntrustedParsedExpenseMoney> =
    splitType === "equal"
      ? { ...base, splitType: "equal", allocations: [] }
      : { ...base, splitType: "custom", allocations: allocationsResult.value };
  deepFreeze(result);
  return { ok: true, value: result };
}
