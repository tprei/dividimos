import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { buildExpensePayload, type DraftExpenseState } from "@/expenses/domain/draft-to-expense";
import { hasUnreadTotal, isSavedEdit, type ExpenseDraft } from "@/expenses/domain/expense-draft";

export function contentsToRecord(
  draft: DraftExpenseState & Pick<ExpenseDraft, "occurredOn">,
): string | undefined {
  const built = buildExpensePayload(draft, draft.occurredOn ?? "");
  return built.ok ? JSON.stringify(built.value) : undefined;
}

export function holdsUnsavedWork(draft: ExpenseDraft, meId: string): boolean {
  if (!isSavedEdit(draft.expense)) return hasMeaningfulDraft(draft, meId);
  if (hasUnreadTotal(draft.expense)) return true;
  const contents = contentsToRecord(draft);
  return contents === undefined || contents !== draft.expense?.recordedContents;
}
