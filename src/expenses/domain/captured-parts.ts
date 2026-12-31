import {
  MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS,
  MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS,
} from "@/ledger/domain/expense-limits";
import { countCodePoints } from "@/shared/kernel/code-points";
import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import { JsonObject } from "@/shared/kernel/wire";
import type { ValidationResult } from "@/shared/kernel/result";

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
        "mode" | "metadata" | "expense_type" | "fee_fields" | "fee_evidence" | "participant" | "payer" | "allocations";
    }>;

export type SourceParticipantMatch = Readonly<{
  spokenName: string;
  matchedHandle: string | null;
  confidence: "high" | "medium" | "low";
}>;

export type ModelContractIssue = Readonly<{
  code: "MODEL_CONTRACT_INVALID";
  category: "structure" | "money" | "item" | "fee";
  path: readonly (string | number)[];
}>;

export function structureIssue(
  source: ExpenseSource,
  path: readonly (string | number)[],
  reason: "missing_key" | "unknown_key" | "wrong_type" | "null" | "array_bound",
): ExpenseDecodeIssue {
  return { code: "invalid_structure", source, path, reason };
}

export function contractIssue(
  source: ExpenseSource,
  reason:
    "mode" | "metadata" | "expense_type" | "fee_fields" | "fee_evidence" | "participant" | "payer" | "allocations",
): ExpenseDecodeIssue {
  return { code: "invalid_source_contract", source, reason };
}

/**
 * Maps every closed `ExpenseDecodeIssue` code to one `ModelContractIssue`
 * category. Adding an issue code without extending this switch fails to
 * compile (`checkNever` below).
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
    case "discount_exceeds_items":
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

const ITEM_KEYS = ["description", "quantity", "unitPriceCents", "totalCents"] as const;
const PARTICIPANT_KEYS = ["spokenName", "matchedHandle", "confidence"] as const;

type Decoded<T> = ValidationResult<T, ExpenseDecodeIssue>;

export function decodeSourceRoot(
  input: unknown,
  source: ExpenseSource,
  keys: readonly string[],
): Decoded<Record<string, unknown>> {
  const parsed = JsonObject.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issue: structureIssue(source, [], "null") };
  }
  for (const key of keys) {
    if (!(key in parsed.data)) {
      return { ok: false, issue: structureIssue(source, [key], "missing_key") };
    }
  }
  if (Object.keys(parsed.data).length !== keys.length) {
    return { ok: false, issue: structureIssue(source, [], "unknown_key") };
  }
  return { ok: true, value: parsed.data };
}

function decodeSourceRow(
  input: unknown,
  source: ExpenseSource,
  path: readonly (string | number)[],
  keys: readonly string[],
): Decoded<Record<string, unknown>> {
  const parsed = JsonObject.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issue: structureIssue(source, path, "wrong_type") };
  }
  const row = parsed.data;
  const found = Object.keys(row).length;
  if (found !== keys.length || !keys.every((key) => key in row)) {
    return { ok: false, issue: structureIssue(source, path, found > keys.length ? "unknown_key" : "missing_key") };
  }
  return { ok: true, value: row };
}

export function decodeSourceTitle(raw: unknown, source: ExpenseSource): Decoded<string> {
  const title = typeof raw === "string" ? raw.trim() : "";
  if (title.length === 0 || countCodePoints(title) > MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS) {
    return { ok: false, issue: contractIssue(source, "metadata") };
  }
  return { ok: true, value: title };
}

export function decodeSourceMerchantName(raw: unknown, source: ExpenseSource): Decoded<string | null> {
  if (raw === null) return { ok: true, value: null };
  if (
    typeof raw !== "string" ||
    raw.trim().length === 0 ||
    countCodePoints(raw) > MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS
  ) {
    return { ok: false, issue: contractIssue(source, "metadata") };
  }
  return { ok: true, value: raw };
}

export function decodeSourceExpenseType(raw: unknown, source: ExpenseSource): Decoded<"single_amount" | "itemized"> {
  if (raw !== "single_amount" && raw !== "itemized") {
    return { ok: false, issue: contractIssue(source, "expense_type") };
  }
  return { ok: true, value: raw };
}

export function decodeSourceItems(raw: unknown, source: ExpenseSource): Decoded<unknown[]> {
  if (!Array.isArray(raw)) {
    return { ok: false, issue: structureIssue(source, ["items"], "wrong_type") };
  }
  const items: unknown[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const row = decodeSourceRow(raw[i], source, ["items", i], ITEM_KEYS);
    if (!row.ok) return row;
    const { description, quantity, unitPriceCents, totalCents } = row.value;
    items.push({ description, quantity, unitPriceCents, totalPriceCents: totalCents });
  }
  return { ok: true, value: items };
}

export function decodeSourceConfidence(value: unknown): "high" | "medium" | "low" | null {
  return value === "high" || value === "medium" || value === "low" ? value : null;
}

export function decodeSourceParticipants(raw: unknown, source: ExpenseSource): Decoded<SourceParticipantMatch[]> {
  if (!Array.isArray(raw)) {
    return { ok: false, issue: structureIssue(source, ["participants"], "wrong_type") };
  }
  const out: SourceParticipantMatch[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const parsedRow = decodeSourceRow(raw[i], source, ["participants", i], PARTICIPANT_KEYS);
    if (!parsedRow.ok) return parsedRow;
    const row = parsedRow.value;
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
