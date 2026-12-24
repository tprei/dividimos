import type { ExpenseCents } from "@/lib/currency";
import { parseExpenseCents, ZERO_EXPENSE_CENTS } from "@/lib/currency";
import type {
  UntrustedParsedExpenseMoney,
  ExpenseMoneyInput,
  CompleteExpenseMoney,
} from "@/lib/expense-money";
import { countCodePoints, validateExpenseMoney, deepFreeze } from "@/lib/expense-money";
import { JsonObject } from "@/lib/wire";
import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import type { ValidationResult } from "@/shared/kernel/result";
import { ZERO_SERVICE_FEE_BASIS_POINTS } from "@/shared/kernel/service-fee";

export const MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS = 160 as const;
export const MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS = 160 as const;
export const MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS = 240 as const;

export type ExpenseSource = "chat" | "voice" | "ocr";

export type ExpenseDecodeIssue =
  | ExpenseMoneyIssue
  | Readonly<{
      code: "invalid_structure";
      source: ExpenseSource;
      path: readonly (string | number)[];
      reason: "missing_key" | "unknown_key" | "wrong_type" | "null" | "array_bound";
    }>
  | Readonly<{
      code: "invalid_source_contract";
      source: ExpenseSource;
      reason:
        | "mode"
        | "metadata"
        | "expense_type"
        | "fee_fields"
        | "fee_evidence"
        | "participant"
        | "payer"
        | "allocations";
    }>;

export type SourceParticipantMatch = Readonly<{
  spokenName: string;
  matchedHandle: string | null;
  confidence: "high" | "medium" | "low";
}>;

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

export type ModelContractIssue = Readonly<{
  code: "MODEL_CONTRACT_INVALID";
  category: "structure" | "money" | "item" | "fee";
  path: readonly (string | number)[];
}>;

function structureIssue(
  source: ExpenseSource,
  path: readonly (string | number)[],
  reason: "missing_key" | "unknown_key" | "wrong_type" | "null" | "array_bound",
): ExpenseDecodeIssue {
  return { code: "invalid_structure", source, path, reason };
}

function contractIssue(
  source: ExpenseSource,
  reason:
    | "mode"
    | "metadata"
    | "expense_type"
    | "fee_fields"
    | "fee_evidence"
    | "participant"
    | "payer"
    | "allocations",
): ExpenseDecodeIssue {
  return { code: "invalid_source_contract", source, reason };
}

/**
 * Maps every closed `ExpenseDecodeIssue` code to one `ModelContractIssue`
 * category. Exhaustive: adding an issue code without extending this switch
 * fails TypeScript (`checkNever` below), by design (issue #477 part 2).
 */
export function toModelContractIssue(issue: ExpenseDecodeIssue): ModelContractIssue {
  const path = "path" in issue ? issue.path : [];
  switch (issue.code) {
    case "invalid_structure":
      return { code: "MODEL_CONTRACT_INVALID", category: "structure", path };
    case "invalid_source_contract":
      return {
        code: "MODEL_CONTRACT_INVALID",
        category: issue.reason === "fee_fields" || issue.reason === "fee_evidence" ? "fee" : "structure",
        path: [],
      };
    case "invalid_item_collection":
    case "invalid_item_structure":
    case "invalid_quantity":
    case "invalid_item_cents":
    case "line_total_mismatch":
    case "itemized_shape_mismatch":
    case "invalid_expense_shape":
      return { code: "MODEL_CONTRACT_INVALID", category: "item", path };
    case "invalid_service_fee":
    case "invalid_fee_configuration":
      return { code: "MODEL_CONTRACT_INVALID", category: "fee", path };
    case "derived_amount_out_of_range":
      return {
        code: "MODEL_CONTRACT_INVALID",
        category: issue.field === "service_fee" ? "fee" : issue.field === "line_total" ? "item" : "money",
        path,
      };
    case "invalid_cents":
    case "amount_out_of_range":
    case "allocation_exceeds_total":
    case "invalid_allocation_weights":
    case "share_total_mismatch":
    case "payer_total_mismatch":
    case "itemized_total_mismatch":
    case "incomplete_expense":
      return { code: "MODEL_CONTRACT_INVALID", category: "money", path };
    default: {
      const checkNever: never = issue;
      throw new Error(`unreachable expense decode issue: ${JSON.stringify(checkNever)}`);
    }
  }
}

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
const SOURCE_ITEM_KEYS = ["description", "quantity", "unitPriceCents", "totalCents"] as const;
const PARTICIPANT_KEYS = ["spokenName", "matchedHandle", "confidence"] as const;
const ALLOCATION_KEYS = ["participantHandle", "shareAmountCents"] as const;

function decodeSourceConfidence(value: unknown): "high" | "medium" | "low" | null {
  return value === "high" || value === "medium" || value === "low" ? value : null;
}

function decodeSourceParticipants(
  raw: unknown,
  source: ExpenseSource,
): ValidationResult<SourceParticipantMatch[], ExpenseDecodeIssue> {
  if (!Array.isArray(raw)) {
    return { ok: false, issue: structureIssue(source, ["participants"], "wrong_type") };
  }
  const out: SourceParticipantMatch[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const parsedRow = JsonObject.safeParse(raw[i]);
    if (!parsedRow.success) {
      return { ok: false, issue: structureIssue(source, ["participants", i], "wrong_type") };
    }
    const row = parsedRow.data;
    const keys = Object.keys(row);
    if (keys.length !== PARTICIPANT_KEYS.length || !PARTICIPANT_KEYS.every((k) => k in row)) {
      return {
        ok: false,
        issue: structureIssue(
          source,
          ["participants", i],
          keys.length > PARTICIPANT_KEYS.length ? "unknown_key" : "missing_key",
        ),
      };
    }
    const spokenName = row.spokenName;
    if (typeof spokenName !== "string" || spokenName.length === 0) {
      return { ok: false, issue: contractIssue(source, "participant") };
    }
    const matchedHandle = row.matchedHandle;
    if (matchedHandle !== null && (typeof matchedHandle !== "string" || matchedHandle.length === 0)) {
      return { ok: false, issue: contractIssue(source, "participant") };
    }
    const confidence = decodeSourceConfidence(row.confidence);
    if (confidence === null) {
      return { ok: false, issue: contractIssue(source, "participant") };
    }
    out.push({ spokenName, matchedHandle, confidence });
  }
  return { ok: true, value: out };
}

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

/** Chat/voice source result types and the shared `decodeExpenseResult` entrypoint. */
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

function decodeChatExpenseResult(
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

/**
 * Decode a raw voice provider result. Same #578/#477 delegation as chat, but
 * voice has no confidence, payer, or split fields - it exposes no confirm/
 * store callback for a low-confidence or ambiguous result at all.
 */
function decodeVoiceExpenseResult(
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

/**
 * Decoded OCR/SEFAZ receipt-scan result. Unlike chat/voice, a receipt may
 * carry a real service fee/fixed fee (Brazilian "taxa de serviço"), so its
 * money is validated in `scan_review` mode: `CompleteExpenseMoney`, never the
 * `source_parse` edit-only shape. An incomplete/zero/unreconciled receipt is
 * rejected here and never reaches `ScannedItemsReview` (issue #477).
 */
export type DecodedReceiptExpense<
  Source extends "ocr",
  M extends CompleteExpenseMoney = CompleteExpenseMoney,
> = Readonly<{
  source: Source;
  merchantName: string | null;
  money: M;
}>;

const RECEIPT_ROOT_KEYS = [
  "merchantName",
  "expenseType",
  "totalAmountCents",
  "serviceFeeBasisPoints",
  "fixedFeesCents",
  "items",
] as const;

/**
 * Decode a raw OCR/SEFAZ receipt-scan result. Structural mirror of the
 * chat/voice decoders (exact root/item keys, #578 quantity, #477 cent/line
 * arithmetic delegated to `validateExpenseMoney`), but items and fees are
 * `scan_review`-complete: the upstream extractor (`receipt-ocr.ts`/
 * `nfce.ts`) must never call this with a fabricated/derived/defaulted
 * quantity, unit price, line total, fee percentage, or root total (#477
 * part 1 "SEFAZ/OCR extraction" rules) - this decoder only proves the wire
 * shape and the exact arithmetic reconciliation, exactly like #468's
 * canonical graph validator does for the persisted graph.
 */
function decodeReceiptExpenseResult(
  source: "ocr",
  input: unknown,
): ValidationResult<DecodedReceiptExpense<"ocr">, ExpenseDecodeIssue> {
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
    items: canonicalItems,
  };
  const moneyResult = validateExpenseMoney(moneyInput, "scan_review");
  if (!moneyResult.ok) {
    return { ok: false, issue: moneyResult.issue };
  }

  const result: DecodedReceiptExpense<"ocr"> = {
    source,
    merchantName,
    money: moneyResult.value,
  };
  deepFreeze(result);
  return { ok: true, value: result };
}

/**
 * Decode a raw chat, voice, or OCR/SEFAZ receipt-scan provider result. Chat/
 * voice have no fee fields and validate money in `source_parse` (edit-only,
 * tolerates an incomplete/zero result); OCR/SEFAZ carry a real service/fixed
 * fee and validate money in `scan_review` (rejects any incomplete/zero/
 * unreconciled result outright - issue #477 "an invalid or incomplete
 * receipt never mounts ScannedItemsReview"). Exact root/item (/participant/
 * allocation, for chat) keys, #578 quantity, and #477 cent/line arithmetic
 * are delegated to `validateExpenseMoney`. Never repairs a defect - #476's
 * malformed-custom-allocation-collapses-to-`[]` rule is the sole documented
 * exception, and it never rejects otherwise-valid base money for it.
 */
export function decodeExpenseResult(
  source: "chat",
  mode: "source_parse",
  raw: unknown,
): ValidationResult<DecodedChatExpense<UntrustedParsedExpenseMoney>, ExpenseDecodeIssue>;
export function decodeExpenseResult(
  source: "voice",
  mode: "source_parse",
  raw: unknown,
): ValidationResult<DecodedVoiceExpense<UntrustedParsedExpenseMoney>, ExpenseDecodeIssue>;
export function decodeExpenseResult(
  source: "ocr",
  mode: "scan_review",
  raw: unknown,
): ValidationResult<DecodedReceiptExpense<"ocr">, ExpenseDecodeIssue>;
export function decodeExpenseResult(
  source: ExpenseSource,
  mode: "source_parse" | "scan_review",
  raw: unknown,
):
  | ValidationResult<DecodedChatExpense<UntrustedParsedExpenseMoney>, ExpenseDecodeIssue>
  | ValidationResult<DecodedVoiceExpense<UntrustedParsedExpenseMoney>, ExpenseDecodeIssue>
  | ValidationResult<DecodedReceiptExpense<"ocr">, ExpenseDecodeIssue> {
  if (source === "chat") return decodeChatExpenseResult(raw);
  if (source === "voice") return decodeVoiceExpenseResult(raw);
  return decodeReceiptExpenseResult(source, raw);
}
