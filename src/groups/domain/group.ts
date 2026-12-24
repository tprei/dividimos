import type { GroupProfileV1, GroupProfileWire } from "@/lib/e2ee/group-profile";
import type { GroupSpending, GroupGuest } from "@/ledger/domain/spending";
import type { Settlement } from "@/ledger/domain/settlement-record";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import type { BalanceRow, Transfer } from "@/ledger/domain/balances";
import type { Me, UserProfile } from "@/people/domain/person";
import type { ChatMessageIdentity } from "@/conversations/domain/message";
import type { GroupKind } from "@/ledger/domain/expense-record";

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
  user: UserProfile;
}

export type ChatLastMessage = Pick<ChatMessageIdentity, "senderId" | "createdAt" | "sender"> & (
  | { erased: false; content: string }
  | { erased: false; content: null; status: "locked" | "invalid" }
  | { erased: true; content: null }
);

export type GroupAvatar = GroupProfileV1["avatar"];

export interface GroupOverviewData {
  avatar: GroupAvatar;
  spending: GroupSpending | null;
}

export type DmState = "normal" | "declined";

export interface GroupSnapshot {
  group: Group;
  dmCounterparty: UserProfile | null;
  dmState: DmState;
  members: GroupMember[];
  balances: BalanceRow[];
  guests: GroupGuest[];
  settlements: Settlement[];
  recentExpenses: ExpenseSummary[];
  lastEventId: number;
  unreadCount: number;
  lastMessage: ChatLastMessage | null;
  lastActivityAt: string | null;
  expenseCount: number;
  pairwiseEdges: Transfer[];
  archivedAt: string | null;
  financialHistorySharedAt: string | null;
  formerMembers: UserProfile[];
  formerGuests: GroupGuest[];
  overview?: GroupOverviewData;
}

export type GroupLedgerMetadata = Pick<GroupSnapshot,
  "dmCounterparty" | "dmState" | "members" | "lastEventId" | "unreadCount" |
  "lastMessage" | "lastActivityAt" | "archivedAt" | "financialHistorySharedAt" | "formerMembers"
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
