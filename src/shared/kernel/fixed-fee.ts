import { allocateEvenly } from "@/shared/kernel/allocation";
import { ZERO_EXPENSE_CENTS, type ExpenseCents } from "@/shared/kernel/cents";
import type { ExpenseMoneyIssue } from "@/shared/kernel/money-issue";
import type { ValidationResult } from "@/shared/kernel/result";

/**
 * Each person's part of a fixed fee, following how the shares were divided. A
 * bill divided by hand charges only who has an item. A room charges everyone,
 * which shows as a share on someone without an item.
 */
export function fixedFeeParts(
  fixedFeeCents: ExpenseCents | number,
  people: readonly Readonly<{ hasItem: boolean; shareCents: number }>[],
): ValidationResult<readonly ExpenseCents[], ExpenseMoneyIssue> {
  const chargesEveryone = people.some(({ hasItem, shareCents }) => !hasItem && shareCents > 0);
  const charged = people.map(({ hasItem }) => chargesEveryone || hasItem);
  const parts = allocateEvenly(fixedFeeCents, charged.filter(Boolean).length);
  if (!parts.ok) return parts;
  let next = 0;
  return { ok: true, value: charged.map((pays) => (pays ? parts.value[next++] : ZERO_EXPENSE_CENTS)) };
}
