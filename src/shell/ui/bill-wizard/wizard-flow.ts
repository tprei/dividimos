import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { ScanDraftCandidate } from "@/expenses/domain/scan-to-draft";
import type { Step } from "@/expenses/domain/wizard-modes";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { EditBaseVersion } from "@/expenses/ui/wizard/use-wizard-init";
import type { ExpenseType } from "@/ledger/domain/expense-record";
import { NO_CONFLICT, type ExpenseConflict } from "./expense-conflict";

/** What the replace dialog says about the draft the receipt would take over. */
export interface DraftAtStake {
  itemCount: number;
  totalCents: number;
  draftTitle: string;
}

/** A question the wizard is asking, with what it needs to go on after the answer. */
export type WizardDialog =
  | { kind: "leave" }
  | { kind: "discard"; reason: "banner-discard" }
  | { kind: "discard"; reason: "pending-discard" }
  | { kind: "discard"; reason: "type-switch"; billType: ExpenseType }
  | { kind: "discard"; reason: "saved-edit"; billType: ExpenseType }
  | { kind: "discard"; reason: "voice"; result: SpokenExpense; people: ResolvedParticipant[] }
  | { kind: "replace"; candidate: ScanDraftCandidate; draft: DraftAtStake };

export interface WizardFlowState {
  step: Step;
  billType: ExpenseType | null;
  isEditing: boolean;
  isDmMode: boolean;
  /** Group picked before there is a draft to hold it. */
  pendingGroupId: string | null;
  /** Expense whose edit continues from a saved draft, without an id in the URL. */
  resumedEditExpenseId: string | null;
  editBase: EditBaseVersion | null;
  conflict: ExpenseConflict;
  reviewingScan: boolean;
  /** Goes up each time the scan review has to forget its receipt. */
  reviewClearSignal: number;
  resumeDismissed: boolean;
  /** The last question asked. It outlives the answer so the closing dialog keeps its text. */
  dialog: WizardDialog | null;
  dialogOpen: boolean;
}

export const NEW_BILL: WizardFlowState = {
  step: "type",
  billType: null,
  isEditing: false,
  isDmMode: false,
  pendingGroupId: null,
  resumedEditExpenseId: null,
  editBase: null,
  conflict: NO_CONFLICT,
  reviewingScan: false,
  reviewClearSignal: 0,
  resumeDismissed: false,
  dialog: null,
  dialogOpen: false,
};

export type WizardFlowEvent =
  | { type: "go-to"; step: Step }
  | { type: "choose-type"; billType: ExpenseType }
  | { type: "open-bill"; billType: ExpenseType; step: Step }
  | { type: "start-editing"; isEditing: boolean }
  | { type: "resume-edit"; base: EditBaseVersion }
  | { type: "set-edit-base"; base: EditBaseVersion }
  | { type: "set-dm-mode"; isDmMode: boolean }
  | { type: "pick-group"; groupId: string | null }
  | { type: "conflict"; conflict: ExpenseConflict }
  | { type: "accept-latest-version"; base: EditBaseVersion }
  | { type: "review-scan"; reviewing: boolean }
  | { type: "accept-scan" }
  | { type: "discard-scan" }
  | { type: "ask"; dialog: WizardDialog }
  | { type: "close-dialog" }
  | { type: "discard-draft" };

export function wizardFlow(state: WizardFlowState, event: WizardFlowEvent): WizardFlowState {
  switch (event.type) {
    case "go-to":
      return { ...state, step: event.step };
    case "choose-type":
      return { ...state, billType: event.billType };
    case "open-bill":
      return { ...state, billType: event.billType, step: event.step };
    case "start-editing":
      return { ...state, isEditing: event.isEditing };
    case "resume-edit":
      return {
        ...state,
        isEditing: true,
        resumedEditExpenseId: event.base.expenseId,
        editBase: event.base,
      };
    case "set-edit-base":
      return { ...state, editBase: event.base };
    case "set-dm-mode":
      return { ...state, isDmMode: event.isDmMode };
    case "pick-group":
      return { ...state, pendingGroupId: event.groupId };
    case "conflict":
      return { ...state, conflict: event.conflict };
    case "accept-latest-version":
      return { ...state, editBase: event.base, conflict: NO_CONFLICT };
    case "review-scan":
      return { ...state, reviewingScan: event.reviewing };
    case "accept-scan":
      return { ...state, billType: "itemized", step: "items", reviewingScan: false };
    case "discard-scan":
      return { ...state, reviewingScan: false, reviewClearSignal: state.reviewClearSignal + 1 };
    case "ask":
      return { ...state, dialog: event.dialog, dialogOpen: true };
    case "close-dialog":
      return { ...state, dialogOpen: false };
    case "discard-draft":
      return { ...state, step: "type", resumeDismissed: true, dialogOpen: false };
  }
}
