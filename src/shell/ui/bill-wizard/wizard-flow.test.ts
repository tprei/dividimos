import { describe, expect, it } from "vitest";
import { NEW_BILL, wizardFlow, type WizardFlowEvent, type WizardFlowState } from "./wizard-flow";

function after(...events: WizardFlowEvent[]): WizardFlowState {
  return events.reduce(wizardFlow, NEW_BILL);
}

describe("wizardFlow", () => {
  it("keeps the question on screen while its dialog closes", () => {
    const state = after(
      { type: "ask", dialog: { kind: "discard", reason: "type-switch", billType: "itemized" } },
      { type: "close-dialog" },
    );
    expect(state.dialogOpen).toBe(false);
    expect(state.dialog).toEqual({ kind: "discard", reason: "type-switch", billType: "itemized" });
  });

  it("returns to the type step without offering the draft that was just discarded", () => {
    const state = after(
      { type: "open-bill", billType: "itemized", step: "payer" },
      { type: "ask", dialog: { kind: "discard", reason: "pending-discard" } },
      { type: "discard-draft" },
    );
    expect(state).toMatchObject({ step: "type", resumeDismissed: true, dialogOpen: false });
  });

  it("opens an accepted scan on its items and ends the review", () => {
    const state = after({ type: "review-scan", reviewing: true }, { type: "accept-scan" });
    expect(state).toMatchObject({ billType: "itemized", step: "items", reviewingScan: false });
  });

  it("asks the review to forget every discarded scan, even two in a row", () => {
    const state = after({ type: "discard-scan" }, { type: "discard-scan" });
    expect(state.reviewClearSignal).toBe(2);
  });

  it("clears the conflict once the latest version becomes the base", () => {
    const state = after(
      { type: "conflict", conflict: { status: "ready", expenseId: "expense-1", staleVersionNo: 3 } },
      { type: "accept-latest-version", base: { expenseId: "expense-1", versionNo: 4 } },
    );
    expect(state.conflict).toEqual({ status: "none" });
    expect(state.editBase).toEqual({ expenseId: "expense-1", versionNo: 4 });
  });
});
