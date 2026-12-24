import type { ExpenseAllocationIssue } from "@/expenses/domain/allocation-summary";
import { draftTotalCents } from "@/expenses/domain/expense-total";
import type { DraftPayer, ExpenseDraft } from "@/expenses/domain/expense-draft";
import { splitEvenly } from "@/shared/kernel/allocation";

export type PayersResult = { payers: DraftPayer[] } | { issue: ExpenseAllocationIssue } | null;

function payerIssue(draft: ExpenseDraft, userIds: readonly string[]): ExpenseAllocationIssue | null {
  const eligible = new Set(draft.participants.map((participant) => participant.id));
  const seen = new Set<string>();
  for (const [payerIndex, userId] of userIds.entries()) {
    if (!eligible.has(userId)) return { code: "ineligible_payer", payerIndex };
    if (seen.has(userId)) return { code: "duplicate_payer", payerIndex };
    seen.add(userId);
  }
  return null;
}

/** The people split the whole bill evenly. One person pays it all. */
export function payEvenly(draft: ExpenseDraft, userIds: readonly string[]): PayersResult {
  const { expense } = draft;
  if (!expense || userIds.length === 0) return null;
  const issue = payerIssue(draft, userIds);
  if (issue) return { issue };
  const cents = splitEvenly(draftTotalCents(draft), userIds.length);
  return { payers: userIds.map((userId, index) => ({ expenseId: expense.id, userId, amountCents: cents[index] })) };
}

export function payAmount(draft: ExpenseDraft, userId: string, amountCents: number): PayersResult {
  const { expense, payers } = draft;
  if (!expense) return null;
  const issue = payerIssue(draft, [userId]);
  if (issue) return { issue };
  return {
    payers: payers.some((payer) => payer.userId === userId)
      ? payers.map((payer) => (payer.userId === userId ? { ...payer, amountCents } : payer))
      : [...payers, { expenseId: expense.id, userId, amountCents }],
  };
}
