import type { DivisionMethod, ExpensePayload, ExpenseHeader, ExpenseType } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";

export interface SentEdit {
  header: ExpenseHeader;
  payload: ExpensePayload;
}

/** One version sent for an edit, known by its hash. The same edit sealed again is another one. */
export interface SentVersion extends SentEdit {
  versionHash: string;
}

export interface DraftHeader {
  id: string;
  groupId: string;
  creatorId: string;
  title: string;
  merchantName?: string | null;
  expenseType: ExpenseType;
  unreadTotal?: string;
  serviceFeeBasisPoints: number;
  unreadServiceFee?: string;
  fixedFees: number;
  discountCents: number;
  createdAt: string;
  recordedUserIds?: readonly string[];
  /** The version an edit started from. Only a draft that changes a recorded bill has one. */
  recordedVersionNo?: number;
  recordedContents?: string;
  /** Every version sent from this draft that may still be stored, because no answer came. */
  sentEdit?: SentVersion[];
}

/** An edit left open is never the start of a new bill. */
export function isSavedEdit(expense: DraftHeader | null): boolean {
  return expense?.recordedVersionNo !== undefined;
}

export function hasUnreadTotal(expense: DraftHeader | null): boolean {
  return expense?.expenseType === "single_amount" && expense.unreadTotal !== undefined;
}

export interface DraftItem {
  id: string;
  expenseId: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  totalPriceCents: number;
  icon?: string;
  createdAt: string;
}

export interface DraftPayer {
  expenseId: string;
  userId: string;
  amountCents: number;
}

export interface DraftItemSplit {
  id: string;
  itemId: string;
  userId: string;
  splitType: DivisionMethod;
  value: number;
  computedAmountCents: number;
}

export interface DraftSplit {
  userId: string;
  splitType: DivisionMethod;
  value: number;
  computedAmountCents: number;
}

/** A guest participant who doesn't have a Dividimos account yet. */
export interface Guest {
  /** Local ID with "guest_" prefix to distinguish from user IDs. */
  id: string;
  /** What everybody sees. "Ana 2" for a new guest when the group already has an Ana. */
  name: string;
  /** What was typed, when the name had to change. */
  typedName?: string;
  /** Phone number from contact picker, used for WhatsApp claim link delivery. */
  phone?: string;
  /** Persisted guest UUID when loaded from server; null for locally-created guests. */
  remoteId: string | null;
  /** The id a new guest is recorded under, the same in every save. Missing in drafts from before it was kept. */
  mintedId?: string;
}

export interface WizardCreate {
  header: ExpenseHeader;
  payload: ExpensePayload;
  target:
    | { kind: "existing"; groupId: string }
    | { kind: "create"; groupId: string; ownerId: string; groupName: string; memberIds: string[] };
}

export interface PendingCreate {
  clientId: string;
  sent: WizardCreate;
}

/** What to say when the server already held a bill under the id of the one just sent, maybe with other values. */
export const ALREADY_SAVED_MESSAGE = "Essa conta já estava salva. Confira os valores.";

export type GroupPick = "create" | "dm";

export interface GroupChoice {
  groupPick: GroupPick | null;
  createGroupName: string;
}

/** Everything the wizard edits and this device keeps between visits. */
export interface ExpenseDraft extends GroupChoice {
  expense: DraftHeader | null;
  /** User-entered total for single_amount expenses (before computing shares). */
  totalAmountInput: number;
  participants: Person[];
  /** Guest participants who don't have Dividimos accounts yet. */
  guests: Guest[];
  /** The bill went to a group whose bills were not read yet, so nobody knows who its guests are. */
  awaitsGroupGuests: boolean;
  items: DraftItem[];
  payers: DraftPayer[];
  /** Per-item split assignments (itemized wizard). */
  splits: DraftItemSplit[];
  /** Whole-expense split assignments (single_amount wizard). */
  billSplits: DraftSplit[];
  /** Wizard "Data" input (YYYY-MM-DD); null until the wizard sets it. */
  occurredOn: string | null;
  /** Both ids are kept with the draft, so saving it from two tabs records one bill in one group. */
  draftKey: string;
  createGroupId: string;
  /** Receipt access key attached to this draft, or null for nonreceipt expenses. */
  receiptAccessKey: string | null;
}

export type DraftChange = Partial<ExpenseDraft>;

export const DEFAULT_GROUP_CHOICE: GroupChoice = {
  groupPick: null,
  createGroupName: "",
};

let nextId = 1;

export function newDraftId(): string {
  return `local_${Date.now()}_${nextId++}`;
}

export function emptyDraft(): ExpenseDraft {
  return {
    expense: null,
    totalAmountInput: 0,
    participants: [],
    guests: [],
    awaitsGroupGuests: false,
    items: [],
    payers: [],
    splits: [],
    billSplits: [],
    occurredOn: null,
    draftKey: crypto.randomUUID(),
    createGroupId: crypto.randomUUID(),
    receiptAccessKey: null,
    ...DEFAULT_GROUP_CHOICE,
  };
}

function isGroupPick(selection: string | null): selection is GroupPick {
  return selection === "create" || selection === "dm";
}

export function groupIdOfSelection(selection: string | null): string | null {
  return selection === null || isGroupPick(selection) ? null : selection;
}

export function withGroupSelection(draft: ExpenseDraft, selection: string | null): DraftChange {
  return {
    groupPick: isGroupPick(selection) ? selection : null,
    awaitsGroupGuests: false,
    expense: draft.expense ? { ...draft.expense, groupId: groupIdOfSelection(selection) ?? "" } : null,
  };
}

export function personIdsOf(draft: Pick<ExpenseDraft, "participants" | "guests">): string[] {
  return [...draft.participants.map((person) => person.id), ...draft.guests.map((guest) => guest.id)];
}
