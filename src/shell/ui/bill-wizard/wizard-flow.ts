import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import type { ScanDraftCandidate } from "@/expenses/domain/scan-to-draft";
import type { BillLine, BillStep } from "@/expenses/domain/wizard-modes";
import type { ResolvedParticipant } from "@/expenses/ui/voice/voice-review";
import type { EditBaseVersion } from "@/expenses/ui/wizard/use-wizard-init";
import type { SavedBill } from "@/expenses/ui/wizard/use-wizard-submit";
import type { AssignmentGroupTarget } from "@/rooms/domain/room";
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
  | { kind: "discard"; reason: "banner-discard"; start?: () => void; keep?: () => void }
  | { kind: "discard"; reason: "pending-discard" }
  /** A new bill was started over a draft from another visit. */
  | { kind: "discard"; reason: "new-bill"; start: () => void }
  /** The items would give way to one total. */
  | { kind: "discard"; reason: "type-switch" }
  /** A new bill was started over an edit left open. */
  | { kind: "discard"; reason: "saved-edit"; start: () => void; keep?: () => void }
  | { kind: "discard"; reason: "voice"; result: SpokenExpense; people: ResolvedParticipant[] }
  | { kind: "replace"; candidate: ScanDraftCandidate; draft: DraftAtStake };

export interface WizardFlowState {
  step: BillStep;
  /** Screens the back button returns to, from the oldest to the latest. */
  trail: BillStep[];
  /** Looking for "Outra pessoa", over the screen that asked for it. */
  findingPerson: boolean;
  /** The answer open to be changed on the last screen. */
  openLine: BillLine | null;
  /** The draft on this device is the bill on screen, and not one left from another visit. */
  ownsDraft: boolean;
  /** The last two screens were reached, now or before the draft was left, so they keep what was answered in them. */
  formOpened: boolean;
  /** Goes up each time the division has to start over with other people. */
  divisionKey: number;
  /** `?scan=true` opens the camera once, and not again when the first screen comes back. */
  scanOpened: boolean;
  roomGroupAsked: boolean;
  roomTarget: AssignmentGroupTarget | null;
  /** The bill as it was saved. It stays on screen until the wizard is left. */
  saved: SavedBill | null;
  isEditing: boolean;
  isDmMode: boolean;
  /** Expense whose edit continues from a saved draft, without an id in the URL. */
  resumedEditExpenseId: string | null;
  editBase: EditBaseVersion | null;
  conflict: ExpenseConflict;
  scanning: boolean;
  /** Goes up each time the scan review has to forget its receipt. */
  reviewClearSignal: number;
  /** The last question asked. It outlives the answer so the closing dialog keeps its text. */
  dialog: WizardDialog | null;
  dialogOpen: boolean;
}

export const NEW_BILL: WizardFlowState = {
  step: "what",
  trail: [],
  findingPerson: false,
  openLine: null,
  ownsDraft: false,
  formOpened: false,
  divisionKey: 0,
  scanOpened: false,
  roomGroupAsked: false,
  roomTarget: null,
  saved: null,
  isEditing: false,
  isDmMode: false,
  resumedEditExpenseId: null,
  editBase: null,
  conflict: NO_CONFLICT,
  scanning: false,
  reviewClearSignal: 0,
  dialog: null,
  dialogOpen: false,
};

export type WizardFlowEvent =
  | { type: "go-to"; step: BillStep; openLine: BillLine | null }
  | { type: "back" }
  | { type: "open-bill"; step: BillStep; openLine: BillLine | null; resumed?: boolean }
  | { type: "own-draft" }
  | { type: "open-line"; line: BillLine | null }
  | { type: "find-person" }
  | { type: "person-found" }
  | { type: "restart-division" }
  | { type: "scan-opened" }
  | { type: "scan-left" }
  | { type: "pick-room-group"; target: AssignmentGroupTarget }
  | { type: "saved"; bill: SavedBill }
  | { type: "start-over" }
  | { type: "start-editing"; isEditing: boolean }
  | { type: "resume-edit"; base: EditBaseVersion }
  | { type: "set-edit-base"; base: EditBaseVersion }
  | { type: "set-dm-mode"; isDmMode: boolean }
  | { type: "conflict"; conflict: ExpenseConflict }
  | { type: "accept-latest-version"; base: EditBaseVersion }
  | { type: "set-scanning"; scanning: boolean }
  | { type: "accept-scan" }
  | { type: "discard-scan" }
  | { type: "ask"; dialog: WizardDialog }
  | { type: "close-dialog" }
  | { type: "discard-draft" };

/** False when going back means leaving the wizard. */
export function canGoBack({ findingPerson, openLine, trail }: WizardFlowState): boolean {
  return findingPerson || openLine !== null || trail.length > 0;
}

function goBack(state: WizardFlowState): WizardFlowState {
  if (state.findingPerson) return { ...state, findingPerson: false };
  if (state.openLine !== null) return { ...state, openLine: null };
  const step = state.trail.at(-1);
  return step === undefined ? state : { ...state, step, trail: state.trail.slice(0, -1) };
}

/** Going to a screen already passed returns to it, so the trail never repeats itself. */
function goTo(state: WizardFlowState, step: BillStep, openLine: BillLine | null): WizardFlowState {
  const passed = state.trail.indexOf(step);
  const onward = state.step === step ? state.trail : [...state.trail, state.step];
  return {
    ...state,
    step,
    openLine,
    trail: passed === -1 ? onward : state.trail.slice(0, passed),
    findingPerson: false,
    formOpened: state.formOpened || step !== "what",
  };
}

/** The same visit with nothing answered yet. The camera of `?scan=true` had its turn. */
function startOver(state: WizardFlowState): WizardFlowState {
  return { ...NEW_BILL, scanOpened: true, roomGroupAsked: true, reviewClearSignal: state.reviewClearSignal };
}

export function wizardFlow(state: WizardFlowState, event: WizardFlowEvent): WizardFlowState {
  switch (event.type) {
    case "go-to":
      return goTo(state, event.step, event.openLine);
    case "back":
      return goBack(state);
    case "open-bill": {
      const opened = goTo({ ...state, step: "what", trail: [] }, event.step, event.openLine);
      return {
        ...opened,
        // Everything opens in place on the last screen, so only "com quem" has a screen behind it.
        trail: event.step === "who" ? ["what"] : [],
        ownsDraft: true,
        formOpened: opened.formOpened || event.resumed === true,
        roomGroupAsked: true,
        roomTarget: null,
        divisionKey: state.divisionKey + 1,
      };
    }
    case "own-draft":
      return { ...state, ownsDraft: true, roomGroupAsked: true, roomTarget: null };
    case "open-line":
      return { ...state, openLine: event.line };
    case "find-person":
      return { ...state, findingPerson: true };
    case "person-found":
      return { ...state, findingPerson: false };
    case "restart-division":
      return { ...state, divisionKey: state.divisionKey + 1 };
    case "scan-opened":
      return { ...state, scanOpened: true, roomGroupAsked: true };
    case "scan-left":
      return state.roomTarget === null ? state : { ...state, roomGroupAsked: false, roomTarget: null };
    case "pick-room-group":
      return { ...state, roomGroupAsked: true, roomTarget: event.target, scanOpened: false };
    case "saved":
      return { ...state, saved: event.bill, dialogOpen: false };
    case "start-over":
      return startOver(state);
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
    case "conflict":
      return { ...state, conflict: event.conflict };
    case "accept-latest-version":
      return { ...state, editBase: event.base, conflict: NO_CONFLICT, openLine: null };
    case "set-scanning":
      return { ...state, scanning: event.scanning };
    case "accept-scan":
      return { ...state, scanning: false };
    case "discard-scan":
      return { ...state, scanning: false, roomTarget: null, reviewClearSignal: state.reviewClearSignal + 1 };
    case "ask":
      return { ...state, dialog: event.dialog, dialogOpen: true };
    case "close-dialog":
      return { ...state, dialogOpen: false };
    case "discard-draft":
      return { ...startOver(state), dialog: state.dialog };
  }
}
