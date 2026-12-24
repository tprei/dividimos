import { useDraftStore } from "@/expenses/application/draft-store";
import { isSavedEdit } from "@/expenses/infrastructure/draft-intent-storage";
import type { WizardFlow } from "./use-wizard-flow";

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
