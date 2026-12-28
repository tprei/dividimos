import { useDraftStore } from "@/expenses/application/draft-store";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { isSavedEdit } from "@/expenses/domain/expense-draft";
import type { WizardFlow } from "./use-wizard-flow";

export function askBeforeReplacingDraft(
  dispatch: WizardFlow["dispatch"],
  meId: string,
  start: () => void,
): boolean {
  if (askBeforeReplacingEdit(dispatch, start)) return true;
  if (!hasMeaningfulDraft(useDraftStore.getState(), meId)) return false;
  dispatch({ type: "ask", dialog: { kind: "discard", reason: "new-bill", onDiscard: start } });
  return true;
}

export function discardDraft(dispatch: WizardFlow["dispatch"]): void {
  useDraftStore.getState().reset();
  dispatch({ type: "discard-draft" });
}

/** Asks before a new bill takes the place of an edit left open. False when there is no such edit. */
export function askBeforeReplacingEdit(
  dispatch: WizardFlow["dispatch"],
  start: () => void,
  keep?: () => void,
): boolean {
  if (!isSavedEdit(useDraftStore.getState().expense)) return false;
  const onDiscard = () => {
    useDraftStore.getState().reset();
    start();
  };
  dispatch({ type: "ask", dialog: { kind: "discard", reason: "saved-edit", onDiscard, onKeep: keep } });
  return true;
}
