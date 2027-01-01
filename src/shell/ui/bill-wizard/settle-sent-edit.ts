import toast from "react-hot-toast";
import { useDraftStore } from "@/expenses/application/draft-store";
import { findSavedEdit, type SentOutcome } from "@/expenses/application/saved-edit";
import { ALREADY_SAVED_MESSAGE } from "@/expenses/domain/expense-draft";
import { buildExpensePayload, withoutBystanders } from "@/expenses/domain/draft-to-expense";
import { contentsToRecord } from "@/expenses/domain/unsaved-work";
import { loadGroup } from "@/groups/application/load-group";
import { currentSession } from "@/shared/backend/session";
import { todayIsoDate } from "@/shared/kernel/dates";
import { requestErrorMessage } from "@/shared/kernel/request-error";

/**
 * `send`: no unanswered save is stored. `continue`: one is, the draft changed since, and it now starts from that
 * version. `stay`: nothing is sent. `leave`: the draft was already saved and the bill is opening. `superseded`:
 * somebody saved another version instead.
 */
export type SettledEdit = "send" | "continue" | "stay" | "leave" | "superseded";

/**
 * A save was sent from this draft and its answer never came. Reads whether it landed before the person is asked
 * anything, so the numbers on screen count it, and again before a late write is called somebody else's. Once the
 * person left the wizard, the draft and the screen stay as they are.
 */
export async function settleSentEdit(
  router: { replace: (url: string) => void },
  hasLeft: () => boolean,
): Promise<SettledEdit> {
  const session = currentSession();
  const tapped = useDraftStore.getState();
  const { draftKey, expense } = tapped;
  if (!expense?.sentEdit || expense.recordedVersionNo === undefined) return "send";
  const { id: expenseId, groupId, recordedVersionNo, sentEdit } = expense;
  const isSameDraft = () => {
    const now = useDraftStore.getState();
    return session.isCurrent() && now.draftKey === draftKey && now.expense?.id === expenseId;
  };
  // What changed while the check ran was not there when the person tapped Salvar.
  const isBillAsTapped = () =>
    isSameDraft() &&
    contentsToRecord(withoutBystanders(useDraftStore.getState())) === contentsToRecord(withoutBystanders(tapped));

  let outcome: SentOutcome;
  try {
    outcome = await findSavedEdit({ groupId, expenseId, afterVersionNo: recordedVersionNo, sent: sentEdit });
    // Only a save that landed changed what the group shows.
    if (outcome.kind === "landed" && !hasLeft()) await loadGroup(groupId);
  } catch (error) {
    if (!hasLeft() && isSameDraft()) toast.error(requestErrorMessage(error));
    return "stay";
  }
  if (hasLeft() || !isBillAsTapped()) return "stay";
  // The request may still arrive, so the draft goes on remembering it.
  if (outcome.kind !== "landed") return outcome.kind === "missing" ? "send" : "superseded";

  const draft = useDraftStore.getState();
  const built = buildExpensePayload(withoutBystanders(draft), draft.occurredOn ?? todayIsoDate());
  if (built.ok && JSON.stringify(built.value) === JSON.stringify(outcome.edit)) {
    toast(ALREADY_SAVED_MESSAGE);
    draft.reset();
    router.replace(`/app/bill/${expenseId}`);
    return "leave";
  }
  draft.updateExpense({ recordedVersionNo: outcome.versionNo, sentEdit: undefined });
  return "continue";
}
