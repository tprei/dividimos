import type { GroupProfileV1, GroupProfileWire } from "./group-profile";
import type { FormerGuest, GroupGuest, GroupSpending } from "@/ledger/domain/spending";
import type { PaymentRecord, Settlement } from "@/ledger/domain/settlement-record";
import type { ExpenseSummary, GroupKind } from "@/ledger/domain/expense-record";
import type { BalanceRow, Transfer } from "@/ledger/domain/balances";
import type { EditRefusal } from "@/ledger/domain/fact-rules";
import type { Me, Person } from "@/people/domain/person";
import type { ChatLastMessage } from "./message";

export type MemberStatus = "invited" | "accepted";

export interface Group {
  id: string;
  kind: GroupKind;
  name: string;
  creatorId: string;
  dmUserA: string | null;
  dmUserB: string | null;
  ledgerVersion: number;
  createdAt: string;
}

export type GroupWire = Omit<Group, "name">;

export interface GroupMember {
  groupId: string;
  userId: string;
  status: MemberStatus;
  invitedBy: string | null;
  acceptedAt: string | null;
  user: Person;
}

export type GroupAvatar = GroupProfileV1["avatar"];

export interface GroupOverviewData {
  avatar: GroupAvatar;
  spending: GroupSpending | null;
}

export type DmState = "normal" | "declined";

export interface GroupSnapshot {
  group: Group;
  dmCounterparty: Person | null;
  dmState: DmState;
  members: GroupMember[];
  balances: BalanceRow[];
  guests: GroupGuest[];
  /** Who shared the newest active bill, by account or guest id. */
  lastBillPeople?: string[];
  settlements: Settlement[];
  voidedSettlementIds?: string[];
  payments?: PaymentRecord[];
  /** Payments that still count on the server while an undo sent from this device waits for its answer. */
  undoingPayments?: PaymentRecord[];
  /** The current version number of each active expense, from the same fold as the balances. */
  expenseVersions?: Record<string, number>;
  /** What each active expense adds to the balances, from the same fold. */
  expenseBalances?: Record<string, BalanceRow[]>;
  /** Why the viewer cannot change an active expense, for each one they cannot. */
  editRefusals?: Record<string, EditRefusal>;
  recentExpenses: ExpenseSummary[];
  lastEventId: number;
  unreadCount: number;
  lastMessage: ChatLastMessage | null;
  lastActivityAt: string | null;
  expenseCount: number;
  pairwiseEdges: Transfer[];
  archivedAt: string | null;
  financialHistorySharedAt: string | null;
  formerMembers: Person[];
  departedMembers?: Person[];
  formerGuests: FormerGuest[];
  overview?: GroupOverviewData;
}

export type GroupLedgerMetadata = Pick<
  GroupSnapshot,
  | "dmCounterparty"
  | "dmState"
  | "members"
  | "lastEventId"
  | "unreadCount"
  | "lastMessage"
  | "lastActivityAt"
  | "archivedAt"
  | "financialHistorySharedAt"
  | "formerMembers"
> & { group: GroupWire; profile: GroupProfileWire | null };

export type LedgerBootstrap = { me: Me; groups: GroupLedgerMetadata[]; serverTime: string };

export type WireGroupSnapshot = Omit<
  GroupSnapshot,
  "group" | "archivedAt" | "financialHistorySharedAt" | "formerMembers"
> & { group: GroupWire };

export interface GroupArchiveAck {
  groupId: string;
  archivedAt: string | null;
}
