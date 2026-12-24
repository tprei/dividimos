import { useDraftStore } from "@/expenses/application/draft-store";
import { hasMeaningfulDraft } from "@/expenses/domain/draft-content";
import { isSavedEdit } from "@/expenses/infrastructure/draft-intent-storage";
import type { WizardFlow } from "./use-wizard-flow";

export function askBeforeReplacingDraft(
  dispatch: WizardFlow["dispatch"],
  meId: string,
  start: () => void,
): boolean {
  if (askBeforeReplacingEdit(dispatch, start)) return true;
  if (!hasMeaningfulDraft(useDraftStore.getState(), meId)) return false;
  dispatch({ type: "ask", dialog: { kind: "discard", reason: "new-bill", start } });
  return true;
}

/** Asks before a new bill takes the place of an edit left open. False when there is no such edit. */
export function askBeforeReplacingEdit(
  dispatch: WizardFlow["dispatch"],
  start: () => void,
  keep?: () => void,
): boolean {
  if (!isSavedEdit(useDraftStore.getState().expense)) return false;
  dispatch({ type: "ask", dialog: { kind: "discard", reason: "saved-edit", start, keep } });
  return true;
}
