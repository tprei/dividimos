import type { DebtRow } from "@/groups/domain/debts";
import type { Group, GroupMember, GroupSnapshot, MemberStatus } from "@/groups/domain/group";
import type { OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { Me, Person } from "@/people/domain/person";

export function person(fields: Partial<Person> = {}): Person {
  return { id: "user-2", handle: "bob", name: "Bob", avatarUrl: null, isBot: false, ...fields };
}

export function signedInUser(fields: Partial<Me> = {}): Me {
  return {
    ...person({ id: "user-1", handle: "alice", name: "Alice" }),
    email: `${fields.handle ?? "alice"}@example.com`,
    onboarded: true,
    notificationPreferences: {},
    ...fields,
  };
}

export const me = signedInUser();

export function balance(participantId: string, netCents: number): BalanceRow {
  return { kind: "user", participantId, netCents };
}

export function guestBalance(participantId: string, netCents: number): BalanceRow {
  return { kind: "guest", participantId, netCents };
}

export const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };

export function readyReads(...groupIds: string[]): Record<string, LedgerReadStatus> {
  return Object.fromEntries(groupIds.map((groupId) => [groupId, READY]));
}

function groupOf(id: string, fields: Partial<Group> = {}): Group {
  return {
    id,
    kind: "group",
    name: `Group ${id}`,
    creatorId: me.id,
    dmUserA: null,
    dmUserB: null,
    ledgerVersion: 1,
    createdAt: "2026-01-01T00:00:00Z",
    ...fields,
  };
}

type WithGroup<T> = Partial<Omit<T, "group">> & { group?: Partial<Group> };

export function snapshot(groupId: string, { group, ...fields }: WithGroup<GroupSnapshot> = {}): GroupSnapshot {
  return {
    group: groupOf(groupId, group),
    dmState: "normal",
    dmCounterparty: null,
    members: [],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
    ...fields,
  };
}

export function openedMetadata(
  groupId: string,
  { group, ...fields }: WithGroup<OpenedGroupMetadata> = {},
): OpenedGroupMetadata {
  return {
    group: groupOf(groupId, group),
    dmState: "normal",
    dmCounterparty: null,
    members: [],
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    overview: { avatar: { kind: "initials" } },
    ...fields,
  };
}

export function membership(
  groupId: string,
  user: Person,
  fields: Partial<Pick<GroupMember, "status" | "invitedBy" | "acceptedAt">> = {},
): GroupMember {
  const status = fields.status ?? "accepted";
  const acceptedAt = status === "accepted" ? "2026-01-02T00:00:00Z" : null;
  return { groupId, userId: user.id, status, invitedBy: null, acceptedAt, user, ...fields };
}

export function acceptedMembers(groupId: string, ...users: Person[]): GroupMember[] {
  return users.map((user) => membership(groupId, user));
}

export function member(userId: string, status: MemberStatus, invitedBy: string | null = null): GroupMember {
  return namedMember(userId, status, `User ${userId}`, invitedBy);
}

export function namedMember(
  userId: string,
  status: MemberStatus,
  name: string,
  invitedBy: string | null = null,
): GroupMember {
  return membership("g1", person({ id: userId, handle: `${userId}-handle`, name }), { status, invitedBy });
}

export function dmSnapshotWith(groupId: string, members: GroupMember[]): GroupSnapshot {
  const counterparty = members.find((candidate) => candidate.userId !== me.id);
  return snapshot(groupId, {
    group: { kind: "dm", name: "", dmUserA: me.id, dmUserB: counterparty?.userId ?? null },
    members,
  });
}

export function dmSnapshot(groupId: string): GroupSnapshot {
  return snapshot(groupId, {
    group: { kind: "dm", name: "", creatorId: "user-2", dmUserA: me.id, dmUserB: "user-2" },
    members: [member(me.id, "accepted"), member("user-2", "accepted")],
  });
}

export function summary(id: string, groupId: string, fields: Partial<ExpenseSummary> = {}): ExpenseSummary {
  return {
    id,
    groupId,
    creatorId: me.id,
    status: "active",
    occurredOn: "2026-01-01",
    createdAt: "2026-01-01T00:00:00Z",
    versionNo: 1,
    title: `Expense ${id}`,
    merchantName: null,
    expenseType: "single_amount",
    totalCents: 1000,
    myShareCents: 0,
    myPaidCents: 0,
    participantCount: 1,
    ...fields,
  };
}

export function debtRow(fields: Partial<DebtRow> = {}): DebtRow {
  const groupId = fields.groupId ?? "g1";
  const counterpartyId = fields.counterpartyId ?? "user-2";
  return {
    groupId,
    groupName: `Group ${groupId}`,
    isDm: false,
    counterpartyKind: "user",
    counterpartyId,
    counterpartyName: `User ${counterpartyId}`,
    counterpartyHandle: `${counterpartyId}-handle`,
    counterpartyAvatarUrl: null,
    counterpartyDeparted: false,
    amountCents: 1000,
    direction: "owes",
    ...fields,
  };
}
