import type { GroupMember, GroupSnapshot, MemberStatus } from "@/groups/domain/group";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { Me } from "@/people/domain/person";

export const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

export function balance(participantId: string, netCents: number): BalanceRow {
  return { kind: "user", participantId, netCents };
}

export const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };

export function readyReads(...groupIds: string[]): Record<string, LedgerReadStatus> {
  return Object.fromEntries(groupIds.map((groupId) => [groupId, READY]));
}

export function snapshot(groupId: string, overrides: Partial<GroupSnapshot> = {}): GroupSnapshot {
  const base: GroupSnapshot = {
    group: {
      id: groupId,
      kind: "group",
      name: `Group ${groupId}`,
      creatorId: me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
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
  };
  return { ...base, ...overrides, group: { ...base.group, ...overrides.group } };
}

export function member(userId: string, status: MemberStatus, invitedBy: string | null = null): GroupMember {
  return {
    groupId: "g1",
    userId,
    status,
    invitedBy,
    acceptedAt: status === "accepted" ? "2026-01-02T00:00:00Z" : null,
    user: {
      id: userId,
      handle: `${userId}-handle`,
      name: `User ${userId}`,
      avatarUrl: null,
      isBot: false,
    },
  };
}

export function namedMember(userId: string, status: MemberStatus, name: string): GroupMember {
  return { ...member(userId, status), user: { ...member(userId, status).user, name } };
}

export function dmSnapshotWith(groupId: string, members: GroupMember[]): GroupSnapshot {
  const counterparty = members.find((candidate) => candidate.userId !== me.id);
  return snapshot(groupId, {
    group: {
      id: groupId,
      kind: "dm",
      name: "",
      creatorId: me.id,
      dmUserA: me.id,
      dmUserB: counterparty ? counterparty.userId : null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    members,
  });
}

export function summary(id: string, groupId: string): ExpenseSummary {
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
  };
}

export function dmSnapshot(groupId: string): GroupSnapshot {
  return snapshot(groupId, {
    group: {
      id: groupId,
      kind: "dm",
      name: "",
      creatorId: "user-2",
      dmUserA: me.id,
      dmUserB: "user-2",
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    members: [member(me.id, "accepted"), member("user-2", "accepted")],
  });
}
