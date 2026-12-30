import type { QuantityValidationIssue } from "@/shared/kernel/quantity";
import type { ValidationResult } from "@/shared/kernel/result";

export type ExpenseMoneyIssue =
  | { code: "invalid_cents"; path: readonly (string | number)[] }
  | { code: "amount_out_of_range"; path: readonly (string | number)[] }
  | { code: "invalid_service_fee"; path: readonly (string | number)[] }
  | {
      code: "derived_amount_out_of_range";
      field:
        | "line_total"
        | "subtotal"
        | "grand_total"
        | "service_fee"
        | "user_share_total"
        | "guest_share_total"
        | "payer_total";
      itemIndex?: number;
    }
  | { code: "allocation_exceeds_total"; kind: "combined_shares" }
  | {
      code: "invalid_allocation_weights";
      reason: "no_entities" | "zero_weight" | "percentage_total";
    }
  | { code: "share_total_mismatch" }
  | { code: "payer_total_mismatch" }
  | {
      code: "invalid_expense_shape";
      reason: "expense_type" | "single_amount_items";
    }
  | { code: "invalid_item_collection"; reason: "not_array" | "count" }
  | {
      code: "invalid_item_structure";
      itemIndex: number;
      path: readonly (string | number)[];
      reason:
        | "not_object"
        | "missing_key"
        | "unknown_key"
        | "wrong_type"
        | "blank_description"
        | "description_bound";
    }
  | { code: "invalid_quantity"; itemIndex: number; issue: QuantityValidationIssue }
  | {
      code: "invalid_item_cents";
      itemIndex: number;
      field: "unitPriceCents" | "totalPriceCents";
    }
  | { code: "line_total_mismatch"; itemIndex: number }
  | {
      code: "invalid_fee_configuration";
      reason: "single_amount_fee" | "fixed_fee_without_items";
    }
  | {
      code: "itemized_shape_mismatch";
      reason: "nonempty_items_zero_total" | "empty_items_positive_total";
    }
  | { code: "discount_exceeds_items" }
  | { code: "itemized_total_mismatch" }
  | { code: "incomplete_expense" };

export function err<T>(issue: ExpenseMoneyIssue): ValidationResult<T, ExpenseMoneyIssue> {
  return { ok: false, issue };
}
