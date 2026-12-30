import { describe, expect, it } from "vitest";
import type { SavedBill } from "@/expenses/ui/wizard/use-wizard-submit";
import { NEW_BILL, canGoBack, wizardFlow, type WizardFlowEvent, type WizardFlowState } from "./wizard-flow";

function after(...events: WizardFlowEvent[]): WizardFlowState {
  return events.reduce(wizardFlow, NEW_BILL);
}

const TO_WHO: WizardFlowEvent = { type: "go-to", step: "who", openLine: null };
const TO_CHECK: WizardFlowEvent = { type: "go-to", step: "check", openLine: null };
const SAVED: SavedBill = {
  expenseId: "expense-1",
  title: "Churrasco",
  occurredOn: "2026-07-27",
  totalCents: 18600,
  guests: [],
};

describe("moving between the questions", () => {
  it("goes back through the screens one by one, and then has nowhere left to go", () => {
    const check = after({ type: "own-draft" }, TO_WHO, TO_CHECK);
    const who = wizardFlow(check, { type: "back" });
    const what = wizardFlow(who, { type: "back" });
    expect([check.step, who.step, what.step]).toEqual(["check", "who", "what"]);
    expect([check, who, what].map(canGoBack)).toEqual([true, true, false]);
  });

  it("returns to a screen already passed instead of piling it up again", () => {
    const state = after(TO_WHO, TO_CHECK, TO_WHO, TO_CHECK);
    expect(state.step).toBe("check");
    expect(state.trail).toEqual(["what", "who"]);
  });

  it("goes back to the check screen after changing who the bill is with, when it opened there", () => {
    const state = after({ type: "open-bill", step: "check", openLine: null }, TO_WHO, { type: "back" });
    expect(state.step).toBe("check");
    expect(canGoBack(state)).toBe(false);
  });

  it("closes the search for a person, and then the open answer, before leaving the screen", () => {
    const searching = after(TO_WHO, TO_CHECK, { type: "open-line", line: "division" }, { type: "find-person" });
    const open = wizardFlow(searching, { type: "back" });
    const closed = wizardFlow(open, { type: "back" });
    expect(open).toMatchObject({ step: "check", findingPerson: false, openLine: "division" });
    expect(closed).toMatchObject({ step: "check", openLine: null });
  });

  it("lets a bill opened on 'com quem' go back to its first question", () => {
    const state = after({ type: "open-bill", step: "who", openLine: null }, { type: "back" });
    expect(state.step).toBe("what");
    expect(state.ownsDraft).toBe(true);
  });
});

describe("dialogs", () => {
  it("keeps the question on screen while its dialog closes", () => {
    const dialog = { kind: "discard", reason: "type-switch", onDiscard: () => {} } as const;
    const state = after({ type: "ask", dialog }, { type: "close-dialog" });
    expect(state.dialogOpen).toBe(false);
    expect(state.dialog).toBe(dialog);
  });

  it("starts blank after a discard, without opening the camera again", () => {
    const state = after(
      { type: "scan-opened" },
      { type: "open-bill", step: "check", openLine: "division" },
      { type: "ask", dialog: { kind: "discard", reason: "pending-discard", onDiscard: () => {} } },
      { type: "discard-draft" },
    );
    expect(state).toMatchObject({
      step: "what",
      ownsDraft: false,
      formOpened: false,
      openLine: null,
      scanOpened: true,
      dialogOpen: false,
    });
  });
});

describe("a room for a group picked before the receipt", () => {
  const PICKED: WizardFlowEvent = { type: "pick-room-group", target: { kind: "existing", groupId: "g1" } };

  it("opens the camera again for each group picked, and asks again when the camera is left", () => {
    expect(after({ type: "scan-opened" }, PICKED)).toMatchObject({ roomGroupAsked: true, scanOpened: false });
    expect(after(PICKED, { type: "scan-opened" }, { type: "scan-left" })).toMatchObject({
      roomGroupAsked: false,
      roomTarget: null,
    });
  });

  it("forgets the group once the receipt becomes a bill split by hand", () => {
    expect(
      after(
        PICKED,
        { type: "scan-opened" },
        { type: "accept-scan" },
        { type: "open-bill", step: "who", openLine: null },
      ),
    ).toMatchObject({ roomGroupAsked: true, roomTarget: null });
  });

  it("never asks again once the camera opened, the draft took over or a waiting save came back", () => {
    for (const event of [
      { type: "scan-opened" },
      { type: "own-draft" },
      { type: "open-bill", step: "check", openLine: null },
    ] satisfies WizardFlowEvent[]) {
      expect(after(event).roomGroupAsked).toBe(true);
    }
  });

  it("forgets the group when its receipt is thrown away for an older draft", () => {
    expect(after(PICKED, { type: "scan-opened" }, { type: "discard-scan" }).roomTarget).toBeNull();
  });

  it("does not ask for a room's group when the camera was opened from the bill", () => {
    expect(after({ type: "own-draft" }, { type: "scan-left" })).toEqual(after({ type: "own-draft" }));
  });
});

describe("receipts, conflicts and the saved bill", () => {
  it("asks the review to forget every discarded scan, even two in a row", () => {
    const state = after({ type: "discard-scan" }, { type: "discard-scan" });
    expect(state.reviewClearSignal).toBe(2);
  });

  it("clears the conflict and closes the open answer once the latest version is taken", () => {
    const state = after(
      { type: "open-line", line: "division" },
      { type: "conflict", conflict: { status: "ready", expenseId: "expense-1", staleVersionNo: 3 } },
      { type: "accept-latest-version" },
    );
    expect(state.conflict).toEqual({ status: "none" });
    expect(state.openLine).toBeNull();
  });

  it("starts another bill from the saved one with every question open again", () => {
    const state = after(
      { type: "own-draft" },
      TO_WHO,
      TO_CHECK,
      { type: "saved", bill: SAVED },
      { type: "start-over" },
    );
    expect(state).toMatchObject({ saved: null, step: "what", trail: [], ownsDraft: false, formOpened: false });
  });
});
