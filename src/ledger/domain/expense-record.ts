import type { ParticipantKind } from "@/ledger/domain/balances";
import type { Person } from "@/people/domain/person";
import type { PageCursor } from "@/shared/kernel/page";

export type ExpenseType = "itemized" | "single_amount";
export type ExpenseStatus = "active" | "deleted";

export type ExpenseItemPayload = {
  description: string;
  quantityMilliunits: number;
  unitPriceCents: number;
  totalPriceCents: number;
  icon?: string;
};

export type ParticipantRef =
  | { kind: "user"; userId: string }
  | { kind: "guest"; guestId: string | null; displayName: string };

export type ExpensePayerPayload = {
  participantIndex: number;
  amountCents: number;
};

export type ExpenseItemAssignmentPayload = {
  itemIndex: number;
  participantIndex: number;
  amountCents: number;
};

/**
 * How the author described a single-amount division.
 *
 * The cents in `shares` stay authoritative. This records which control the
 * author used so reopening the expense shows that control instead of
 * inferring one from the amounts, which cannot tell an even split from a
 * custom one that happens to be even.
 */
export type DivisionMethod = "equal" | "percentage" | "fixed";

export type ExpensePayload = {
  items: ExpenseItemPayload[];
  participants: ParticipantRef[];
  shares: number[];
  payers: ExpensePayerPayload[];
  itemAssignments: ExpenseItemAssignmentPayload[] | null;
  /** Absent on versions written before this was recorded. */
  splitMethod?: DivisionMethod | null;
};

export interface ExpenseHeader {
  occurredOn: string;
  title: string;
  merchantName: string | null;
  expenseType: ExpenseType;
  totalCents: number;
  serviceFeeBasisPoints: number;
  fixedFeeCents: number;
  discountCents: number;
  receiptAccessKey?: string | null;
}

export interface ChangeSummary {
  title: [string, string] | null;
  totalCents: [number, number] | null;
  participantsAdded: string[];
  participantsRemoved: string[];
  payersChanged: boolean;
}

export interface ExpenseVersion extends ExpenseHeader {
  expenseId: string;
  versionNo: number;
  authorId: string;
  createdAt: string;
  payload: ExpensePayload;
  changeSummary: ChangeSummary | null;
}

export interface ExpenseSummary {
  id: string;
  groupId: string;
  creatorId: string;
  status: ExpenseStatus;
  occurredOn: string;
  createdAt: string;
  versionNo: number;
  title: string;
  merchantName: string | null;
  expenseType: ExpenseType;
  totalCents: number;
  myShareCents: number;
  myPaidCents: number;
  participantCount: number;
}

/** Someone with no account on the bill. Whoever claims a guest is listed as a user from then on. */
export interface GuestParticipant {
  id: string;
  displayName: string;
  claimLinkGeneration: number;
}

export interface Participant {
  participantIndex: number;
  kind: ParticipantKind;
  shareCents: number;
  paidCents: number;
  user: Person | null;
  guest: GuestParticipant | null;
}

export interface ExpenseRecord {
  id: string;
  groupId: string;
  creatorId: string;
  status: ExpenseStatus;
  currentVersionNo: number;
  lastRecordedVersionNo: number;
  occurredOn: string;
  createdAt: string;
  deletedAt: string | null;
  deletedBy: string | null;
}

export interface ExpenseGroupSummary {
  id: string;
  name: string;
  kind: GroupKind;
}

export interface ExpenseDetail {
  expense: ExpenseRecord;
  current: ExpenseVersion;
  versions: ExpenseVersion[];
  participants: Participant[];
  group: ExpenseGroupSummary;
}

export type LedgerExpenseContext = {
  groupId: string;
  assignmentRoom: { id: string; hostUserId: string } | null;
  claimLinks: { guestId: string; generation: number }[];
};

export type ExpenseReadHealth = {
  invalidLatest: boolean;
  unsupported: boolean;
  contentInconsistent: boolean;
  chainValid: boolean | null;
  lastRecordedVersionNo: number;
};

/** Envelope returned by every cursored expense history read. */
export interface ExpensePage {
  expenses: ExpenseSummary[];
  nextCursor: PageCursor | null;
  complete: boolean;
  /** Count over the whole visible scope, not the page; null while a group in it has not opened. */
  total: number | null;
}

export type GroupKind = "group" | "dm";

export interface RoomExpenseMetadata {
  id: string;
  hostUserId: string;
}

export interface ExpenseContext {
  detail: ExpenseDetail;
  assignmentRoom: RoomExpenseMetadata | null;
}
