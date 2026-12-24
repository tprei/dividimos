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

export const SOURCE_ITEM_KEYS = ["description", "quantity", "unitPriceCents", "totalCents"] as const;
const PARTICIPANT_KEYS = ["spokenName", "matchedHandle", "confidence"] as const;

export function decodeSourceConfidence(value: unknown): "high" | "medium" | "low" | null {
  return value === "high" || value === "medium" || value === "low" ? value : null;
}

export function decodeSourceParticipants(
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
