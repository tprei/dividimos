import {
  contractIssue,
  decodeSourceConfidence,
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
  type ExpenseMoneyInput,
  validateExpenseMoney,
  type UntrustedParsedExpenseMoney,
} from "@/expenses/domain/expense-money";
import { deepFreeze } from "@/shared/kernel/deep-freeze";
import { type ExpenseCents, parseExpenseCents, ZERO_EXPENSE_CENTS } from "@/shared/kernel/cents";
import type { ValidationResult } from "@/shared/kernel/result";
import { ZERO_SERVICE_FEE_BASIS_POINTS } from "@/shared/kernel/service-fee";
import { JsonObject } from "@/shared/kernel/wire";

/** One participant's exact custom-split share, keyed by handle ("SELF" for the sender). */
export type CanonicalChatAllocation = Readonly<{
  participantHandle: string;
  shareAmountCents: ExpenseCents;
}>;

export type DecodedChatExpense<M extends UntrustedParsedExpenseMoney> = Readonly<{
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
        allocations: readonly [] | readonly [CanonicalChatAllocation, CanonicalChatAllocation];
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
 * Decode the raw `allocations` array. `equal` requires a present
 * empty array (else `invalid_source_contract/allocations`). `custom` never
 * rejects — any missing/non-array/wrong-cardinality/malformed-row array
 * collapses to the edit-only empty sentinel `[]`, and only an exactly-two
 * structurally-valid-row array survives as branded allocations.
 */
function decodeChatAllocations(
  rawAllocations: unknown,
  splitType: "equal" | "custom",
): ValidationResult<readonly [] | readonly [CanonicalChatAllocation, CanonicalChatAllocation], ExpenseDecodeIssue> {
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
  const root = decodeSourceRoot(input, "chat", CHAT_ROOT_KEYS);
  if (!root.ok) return root;
  const raw = root.value;
  const title = decodeSourceTitle(raw.title, "chat");
  if (!title.ok) return title;
  const merchantName = decodeSourceMerchantName(raw.merchantName, "chat");
  if (!merchantName.ok) return merchantName;

  const confidence = decodeSourceConfidence(raw.confidence);
  if (confidence === null) {
    return { ok: false, issue: contractIssue("chat", "metadata") };
  }

  const payerHandleRaw = raw.payerHandle;
  if (payerHandleRaw !== null && (typeof payerHandleRaw !== "string" || payerHandleRaw.length === 0)) {
    return { ok: false, issue: contractIssue("chat", "payer") };
  }
  const payerHandle: string | null = payerHandleRaw;

  const expenseType = decodeSourceExpenseType(raw.expenseType, "chat");
  if (!expenseType.ok) return expenseType;

  const splitType = raw.splitType;
  if (splitType !== "equal" && splitType !== "custom") {
    return { ok: false, issue: contractIssue("chat", "allocations") };
  }

  const items = decodeSourceItems(raw.items, "chat");
  if (!items.ok) return items;
  const participants = decodeSourceParticipants(raw.participants, "chat");
  if (!participants.ok) return participants;
  const allocations = decodeChatAllocations(raw.allocations, splitType);
  if (!allocations.ok) return allocations;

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

  const base = {
    source: "chat" as const,
    title: title.value,
    merchantName: merchantName.value,
    participants: participants.value,
    payerHandle,
    confidence,
    money: money.value,
  };
  const result: DecodedChatExpense<UntrustedParsedExpenseMoney> =
    splitType === "equal"
      ? { ...base, splitType: "equal", allocations: [] }
      : { ...base, splitType: "custom", allocations: allocations.value };
  deepFreeze(result);
  return { ok: true, value: result };
}
