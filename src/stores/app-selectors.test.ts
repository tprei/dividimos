import { beforeEach, describe, expect, it } from "vitest";
import type {
  BalanceRow,
  ChatMessage,
  ExpenseSummary,
  GroupEvent,
  GroupMember,
  GroupSnapshot,
  LedgerReadStatus,
  Me,
  MemberStatus,
  UserProfile,
} from "@/types/ledger";
import { makeExpenseDetail } from "@/test/fixtures";
import { type ConversationState, useAppStore } from "./app-store";
import {
  formatOccurredOn,
  groupNameOf,
  isHistoryPending,
  personMoneyGroupIds,
  rankKnownPeople,
  selectAggregateMoneyRead,
  selectConversationListSections,
  selectDisplayedArchivedGroupIds,
  selectDmMembership,
  selectExpenseList,
  selectGroupDisplayedArchived,
  selectGuestReceiptCents,
  selectHomeRecentBills,
  selectKnownUser,
  selectLedgerRead,
  selectMoneyPending,
  selectMoneyRead,
  selectMyDebts,
  selectMyExpenseRows,
  selectPairEdgeCents,
  selectPendingInvitations,
  selectPersonMoneyRead,
  selectRecentBills,
  selectRecordedExpenseDetail,
  selectTransfers,
  selectUnreadTotal,
  selectVisibleActivityEvents,
  selectGroupListSections,
  sharedGroupsWith,
} from "./app-selectors";

const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

function balance(participantId: string, netCents: number): BalanceRow {
  return { kind: "user", participantId, netCents };
}

const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };

function readyReads(...groupIds: string[]): Record<string, LedgerReadStatus> {
  return Object.fromEntries(groupIds.map((groupId) => [groupId, READY]));
}

function snapshot(groupId: string, overrides: Partial<GroupSnapshot> = {}): GroupSnapshot {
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

function member(userId: string, status: MemberStatus, invitedBy: string | null = null): GroupMember {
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

function namedMember(userId: string, status: MemberStatus, name: string): GroupMember {
  return { ...member(userId, status), user: { ...member(userId, status).user, name } };
}

function dmSnapshotWith(groupId: string, members: GroupMember[]): GroupSnapshot {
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

function summary(id: string, groupId: string): ExpenseSummary {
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

beforeEach(() => {
  useAppStore.getState().reset();
});

describe("selectLedgerRead", () => {
  it("reads a group without a finished encrypted read as loading", () => {
    expect(selectLedgerRead(useAppStore.getState(), "g1")).toEqual({ kind: "loading" });
    useAppStore.setState({ ledgerRead: { g1: { kind: "locked", blockedAtSeq: 4 } } });
    expect(selectLedgerRead(useAppStore.getState(), "g1")).toEqual({ kind: "locked", blockedAtSeq: 4 });
  });
});

describe("selectMoneyRead", () => {
  it("is the group's read kind, loading until a read finishes", () => {
    expect(selectMoneyRead(useAppStore.getState(), "g1")).toBe("loading");
    useAppStore.setState({ ledgerRead: { g1: { kind: "error", code: "network" } } });
    expect(selectMoneyRead(useAppStore.getState(), "g1")).toBe("error");
  });

  it("reads a cached paint as loading", () => {
    useAppStore.setState({ ledgerRead: { g1: { kind: "stale", lastSeq: 1 } } });
    expect(selectMoneyRead(useAppStore.getState(), "g1")).toBe("loading");
  });
});

describe("selectMoneyPending", () => {
  it("is true only for a ready read that shows this device's unconfirmed facts", () => {
    useAppStore.setState({ ledgerRead: { g1: { kind: "ready", lastSeq: 1, pending: true } } });
    expect(selectMoneyPending(useAppStore.getState(), "g1")).toBe(true);
    expect(selectMoneyRead(useAppStore.getState(), "g1")).toBe("ready");

    useAppStore.setState({ ledgerRead: { g1: { kind: "ready", lastSeq: 1 } } });
    expect(selectMoneyPending(useAppStore.getState(), "g1")).toBe(false);

    useAppStore.setState({ ledgerRead: { g1: { kind: "stale", lastSeq: 1 } } });
    expect(selectMoneyPending(useAppStore.getState(), "g1")).toBe(false);
  });
});

describe("selectAggregateMoneyRead", () => {
  it("is ready only when every accepted group not displayed as archived is, preferring loading, then error, then locked", () => {
    const accepted = [member(me.id, "accepted")];
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: accepted }),
        g2: snapshot("g2", { members: accepted }),
        g3: snapshot("g3", { members: accepted }),
        archived: snapshot("archived", { members: accepted, archivedAt: "2026-01-03T00:00:00Z" }),
        invited: snapshot("invited", { members: [member(me.id, "invited")] }),
      },
      groupOrder: ["g1", "g2", "g3", "archived", "invited"],
    });
    const aggregateWith = (ledgerRead: Record<string, LedgerReadStatus>) => {
      useAppStore.setState({ ledgerRead });
      return selectAggregateMoneyRead(useAppStore.getState());
    };
    const locked: LedgerReadStatus = { kind: "locked", blockedAtSeq: null };
    const failed: LedgerReadStatus = { kind: "error", code: "network" };

    expect(aggregateWith(readyReads("g1", "g2", "g3", "archived"))).toBe("ready");
    expect(aggregateWith(readyReads("g1", "g2", "g3"))).toBe("loading");
    expect(aggregateWith({ ...readyReads("g1", "g2", "g3"), archived: { kind: "stale", lastSeq: 1 } })).toBe("loading");
    expect(aggregateWith({ g1: READY, g2: locked, g3: READY, archived: READY })).toBe("locked");
    expect(aggregateWith({ g1: READY, g2: READY, g3: READY, archived: locked })).toBe("locked");
    expect(aggregateWith({ g1: locked, g2: failed, g3: READY, archived: READY })).toBe("error");
    expect(aggregateWith({ g1: locked, g2: failed })).toBe("loading");
  });

  it("is loading without the viewer's identity", () => {
    useAppStore.setState({
      me: null,
      groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) },
      groupOrder: ["g1"],
      ledgerRead: readyReads("g1"),
    });
    expect(selectAggregateMoneyRead(useAppStore.getState())).toBe("loading");
  });
});

describe("selectPersonMoneyRead", () => {
  const carol = "user-2";
  const carolUser = member(carol, "accepted").user;
  const withCarol = [member(me.id, "accepted"), member(carol, "accepted")];

  it("holds a person's money until every group they share, former ones included, is ready", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: withCarol }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          formerMembers: [carolUser],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      groupOrder: ["g1", "g2"],
      ledgerRead: { g1: READY },
    });
    expect(selectPersonMoneyRead(useAppStore.getState(), carol)).toBe("loading");

    useAppStore.setState({ ledgerRead: readyReads("g1", "g2") });
    expect(selectPersonMoneyRead(useAppStore.getState(), carol)).toBe("ready");
  });

  it("holds a person's money at the locked read of an archived shared group", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: withCarol, archivedAt: "2026-01-03T00:00:00Z" }) },
      groupOrder: ["g1"],
      ledgerRead: { g1: { kind: "locked", blockedAtSeq: null } },
    });
    expect(selectPersonMoneyRead(useAppStore.getState(), carol)).toBe("locked");

    useAppStore.setState({ me: null });
    expect(selectPersonMoneyRead(useAppStore.getState(), carol)).toBe("loading");
  });

  it("lists the groups that carry money with a person: both accepted, or the person left", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: withCarol }),
        g2: snapshot("g2", { members: [member(me.id, "accepted")], formerMembers: [carolUser] }),
        g3: snapshot("g3", { members: [member(me.id, "accepted"), member(carol, "invited")] }),
      },
      groupOrder: ["g1", "g2", "g3"],
    });
    expect(personMoneyGroupIds(useAppStore.getState(), carol)).toEqual(["g1", "g2"]);
  });
});

describe("selectGroupDisplayedArchived", () => {
  const archived = snapshot("g1", {
    members: [member(me.id, "accepted")],
    archivedAt: "2026-01-03T00:00:00Z",
  });

  it("is true only for an archived group the viewer has joined, with money ready and settled", () => {
    useAppStore.setState({ me, ledgerRead: readyReads("g1") });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), archived)).toBe(true);
  });

  it("is false while the money read is missing, locked, or unsettled", () => {
    useAppStore.setState({ me, ledgerRead: {} });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), archived)).toBe(false);

    useAppStore.setState({ ledgerRead: { g1: { kind: "locked", blockedAtSeq: null } } });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), archived)).toBe(false);

    useAppStore.setState({ ledgerRead: readyReads("g1") });
    const unsettled = { ...archived, balances: [balance(me.id, 100)] };
    expect(selectGroupDisplayedArchived(useAppStore.getState(), unsettled)).toBe(false);
  });

  it("is false for an active group, an invitation, or no signed-in viewer", () => {
    useAppStore.setState({ me, ledgerRead: readyReads("g1") });
    const active = { ...archived, archivedAt: null };
    const invited = snapshot("g1", {
      members: [member(me.id, "invited")],
      archivedAt: "2026-01-03T00:00:00Z",
    });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), active)).toBe(false);
    expect(selectGroupDisplayedArchived(useAppStore.getState(), invited)).toBe(false);

    useAppStore.setState({ me: null });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), archived)).toBe(false);
  });

  it("is false while the money read is pending on staged facts", () => {
    useAppStore.setState({ me, ledgerRead: { g1: { kind: "ready", lastSeq: 3, pending: true } } });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), archived)).toBe(false);
  });
});

describe("selectDisplayedArchivedGroupIds", () => {
  it("keeps the same set across a refresh that leaves the displayed ids unchanged", () => {
    const archived = snapshot("g1", {
      members: [member(me.id, "accepted")],
      archivedAt: "2026-01-03T00:00:00Z",
    });
    useAppStore.setState({ me, groups: { g1: archived }, ledgerRead: readyReads("g1") });
    const before = selectDisplayedArchivedGroupIds(useAppStore.getState());
    expect([...before]).toEqual(["g1"]);

    useAppStore.setState({ groups: { g1: { ...archived, unreadCount: 3 } } });
    expect(selectDisplayedArchivedGroupIds(useAppStore.getState())).toBe(before);

    useAppStore.setState({ ledgerRead: {} });
    expect([...selectDisplayedArchivedGroupIds(useAppStore.getState())]).toEqual([]);
  });
});

describe("selectTransfers", () => {
  it("minimizes balances into transfers", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { balances: [balance("user-1", -500), balance("user-2", 500)] }) },
      groupOrder: ["g1"],
    });
    expect(selectTransfers(useAppStore.getState(), "g1")).toEqual([
      { fromKind: "user", fromId: "user-1", toId: "user-2", amountCents: 500 },
    ]);
  });

  it("returns the same array identity while ledgerVersion and balances identity are unchanged", () => {
    const snapshotA = snapshot("g1", { balances: [balance("user-1", -500), balance("user-2", 500)] });
    useAppStore.setState({ me, groups: { g1: snapshotA }, groupOrder: ["g1"] });

    const first = selectTransfers(useAppStore.getState(), "g1");
    const second = selectTransfers(useAppStore.getState(), "g1");

    expect(second).toBe(first);
  });

  it("recomputes when the balances array identity changes without a ledgerVersion bump", () => {
    const balances = [balance("user-1", -500), balance("user-2", 500)];
    useAppStore.setState({ me, groups: { g1: snapshot("g1", { balances }) }, groupOrder: ["g1"] });
    const before = selectTransfers(useAppStore.getState(), "g1");

    useAppStore.setState({
      groups: { g1: snapshot("g1", { balances: [...balances, balance("user-3", 0)] }) },
    });
    const after = selectTransfers(useAppStore.getState(), "g1");

    expect(after).not.toBe(before);
    expect(after).toEqual(before);
  });
});

describe("selectPairEdgeCents", () => {
  it("returns the minimized edge amount in the requested direction", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { balances: [balance("user-1", -500), balance("user-2", 500)] }) },
      groupOrder: ["g1"],
    });

    expect(selectPairEdgeCents(useAppStore.getState(), "g1", "user-1", "user-2")).toBe(500);
    expect(selectPairEdgeCents(useAppStore.getState(), "g1", "user-2", "user-1")).toBe(0);
  });

  it("returns 0 when a reroute dissolves the pair edge while the debt survives", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          balances: [
            balance("user-a", -50),
            balance("user-b", 150),
            balance("user-c", 50),
            balance("user-d", -150),
          ],
        }),
      },
      groupOrder: ["g1"],
    });

    // Greedy pairs D→B 150 and A→C 50; no A→B edge exists.
    expect(selectPairEdgeCents(useAppStore.getState(), "g1", "user-a", "user-b")).toBe(0);
    expect(selectPairEdgeCents(useAppStore.getState(), "g1", "user-d", "user-b")).toBe(150);
  });
});

describe("selectGuestReceiptCents", () => {
  const withEdge = snapshot("g1", {
    guests: [{ id: "guest-1", displayName: "Lucas", expenseId: "exp-1" }],
    balances: [
      { kind: "guest", participantId: "guest-1", netCents: -302 },
      balance("user-1", 302),
    ],
  });

  it("offers the live edge while the guest is still on the expense", () => {
    useAppStore.setState({ groups: { g1: withEdge }, ledgerRead: readyReads("g1") });
    expect(selectGuestReceiptCents(useAppStore.getState(), "g1", "guest-1", "user-1")).toBe(302);
  });

  it("keeps the live edge while a receipt is in flight", () => {
    useAppStore.setState({
      groups: { g1: withEdge },
      ledgerRead: { g1: { kind: "ready", lastSeq: 1, pending: true } },
    });
    expect(selectGuestReceiptCents(useAppStore.getState(), "g1", "guest-1", "user-1")).toBe(302);
  });

  it.each<[string, LedgerReadStatus]>([
    ["loading", { kind: "loading" }],
    ["stale", { kind: "stale", lastSeq: 1 }],
    ["locked", { kind: "locked", blockedAtSeq: 1 }],
    ["errored", { kind: "error", code: "network" }],
  ])("offers nothing while the money read is %s", (_, ledgerRead) => {
    useAppStore.setState({ groups: { g1: withEdge }, ledgerRead: { g1: ledgerRead } });
    expect(selectGuestReceiptCents(useAppStore.getState(), "g1", "guest-1", "user-1")).toBe(0);
  });

  it("offers nothing once the guest has left the expense", () => {
    const left = snapshot("g1", {
      formerGuests: [{ id: "guest-1", displayName: "Lucas", expenseId: "exp-1" }],
      balances: withEdge.balances,
    });
    useAppStore.setState({ groups: { g1: left }, ledgerRead: readyReads("g1") });
    expect(selectGuestReceiptCents(useAppStore.getState(), "g1", "guest-1", "user-1")).toBe(0);
  });
});

describe("selectMyDebts", () => {
  it("filters to groups where I owe or am owed, in groupOrder order", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { balances: [balance("user-1", -500), balance("user-2", 500)] }),
        g2: snapshot("g2", { balances: [balance("user-2", -200), balance("user-3", 200)] }),
        g3: snapshot("g3", { balances: [balance("user-1", 300), balance("user-4", -300)] }),
      },
      groupOrder: ["g1", "g2", "g3"],
      ledgerRead: readyReads("g1", "g2", "g3"),
    });

    const debts = selectMyDebts(useAppStore.getState());

    expect(debts.map((row) => row.groupId)).toEqual(["g1", "g3"]);
    expect(debts[0]?.owes).toEqual([{ fromKind: "user", fromId: "user-1", toId: "user-2", amountCents: 500 }]);
    expect(debts[0]?.owed).toEqual([]);
    expect(debts[1]?.owes).toEqual([]);
    expect(debts[1]?.owed).toEqual([{ fromKind: "user", fromId: "user-4", toId: "user-1", amountCents: 300 }]);
  });

  it("returns the cached array while groups and me are unchanged", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { balances: [balance("user-1", -500), balance("user-2", 500)] }) },
      groupOrder: ["g1"],
      ledgerRead: readyReads("g1"),
    });

    const first = selectMyDebts(useAppStore.getState());
    expect(selectMyDebts(useAppStore.getState())).toBe(first);
  });

  it("skips groups whose money is not ready and rebuilds when a read finishes", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { balances: [balance("user-1", -500), balance("user-2", 500)] }),
        g2: snapshot("g2", { balances: [balance("user-1", 300), balance("user-4", -300)] }),
      },
      groupOrder: ["g1", "g2"],
      ledgerRead: { g1: READY, g2: { kind: "locked", blockedAtSeq: 2 } },
    });
    expect(selectMyDebts(useAppStore.getState()).map((row) => row.groupId)).toEqual(["g1"]);

    useAppStore.setState({ ledgerRead: readyReads("g1", "g2") });
    expect(selectMyDebts(useAppStore.getState()).map((row) => row.groupId)).toEqual(["g1", "g2"]);
  });
});

describe("selectUnreadTotal", () => {
  it("sums unreadCount across groups", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { unreadCount: 2 }), g2: snapshot("g2", { unreadCount: 5 }) },
    });

    expect(selectUnreadTotal(useAppStore.getState())).toBe(7);
  });

  it("skips archived groups", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { unreadCount: 2 }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          unreadCount: 5,
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      groupOrder: ["g1", "g2"],
      ledgerRead: readyReads("g2"),
    });

    expect(selectUnreadTotal(useAppStore.getState())).toBe(2);
  });

  it("counts an archived group again until its money is ready and settled", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { unreadCount: 2 }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          unreadCount: 5,
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      groupOrder: ["g1", "g2"],
      ledgerRead: readyReads("g2"),
    });
    expect(selectUnreadTotal(useAppStore.getState())).toBe(2);

    useAppStore.setState({ ledgerRead: {} });
    expect(selectUnreadTotal(useAppStore.getState())).toBe(7);

    useAppStore.setState({
      groups: {
        g1: snapshot("g1", { unreadCount: 2 }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          unreadCount: 5,
          archivedAt: "2026-01-03T00:00:00Z",
          balances: [balance(me.id, -400)],
        }),
      },
      ledgerRead: readyReads("g2"),
    });
    expect(selectUnreadTotal(useAppStore.getState())).toBe(7);
  });

  it("skips groups where the viewer is still invited", () => {
    useAppStore.setState({
      me,
      groups: {
        dm1: snapshot("dm1", {
          group: {
            id: "dm1",
            kind: "dm",
            name: "",
            creatorId: "user-2",
            dmUserA: me.id,
            dmUserB: "user-2",
            ledgerVersion: 1,
            createdAt: "2026-01-01T00:00:00Z",
          },
          members: [member(me.id, "invited", "user-2"), member("user-2", "accepted")],
          unreadCount: 4,
        }),
        g1: snapshot("g1", { members: [member(me.id, "accepted")], unreadCount: 2 }),
      },
      groupOrder: ["dm1", "g1"],
    });

    expect(selectUnreadTotal(useAppStore.getState())).toBe(2);
  });
});

describe("selectGroupListSections", () => {
  it("splits accepted groups by archive state, keeping groupOrder order", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: [member(me.id, "accepted")] }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          unreadCount: 3,
          archivedAt: "2026-01-03T00:00:00Z",
        }),
        g3: snapshot("g3", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
        g4: snapshot("g4", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-04T00:00:00Z",
          balances: [{ kind: "user", participantId: me.id, netCents: -400 }],
        }),
      },
      ledgerRead: readyReads("g2", "g3", "g4"),
      groupOrder: ["g2", "g1", "g4", "g3"],
    });

    const sections = selectGroupListSections(useAppStore.getState());

    expect(sections.active.map((s) => s.group.id)).toEqual(["g1", "g4"]);
    expect(sections.archived.map((s) => s.group.id)).toEqual(["g2", "g3"]);
    expect(sections.archivedUnreadCount).toBe(1);
  });

  it("applies today's joined rule: only kind group with my accepted membership", () => {
    useAppStore.setState({
      me,
      groups: {
        invited: snapshot("invited", { members: [member(me.id, "invited", "user-2")] }),
        dm: snapshot("dm", {
          members: [member(me.id, "accepted")],
          group: {
            id: "dm",
            kind: "dm",
            name: "",
            creatorId: me.id,
            dmUserA: me.id,
            dmUserB: "user-2",
            ledgerVersion: 1,
            createdAt: "2026-01-01T00:00:00Z",
          },
        }),
      },
      groupOrder: ["invited", "dm"],
    });

    const sections = selectGroupListSections(useAppStore.getState());

    expect(sections.active).toEqual([]);
    expect(sections.archived).toEqual([]);
  });

  it("keeps the sections while groups identity is unchanged", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) },
      groupOrder: ["g1"],
    });
    const before = selectGroupListSections(useAppStore.getState());

    useAppStore.setState({ activityViewedAt: { [me.id]: "2026-02-01T00:00:00Z" } });

    expect(selectGroupListSections(useAppStore.getState())).toBe(before);
  });

  it("keeps an archived group active until its money is read and settled", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      groupOrder: ["g1"],
      ledgerRead: readyReads("g1"),
    });
    const settled = selectGroupListSections(useAppStore.getState());
    expect(settled.archived.map((s) => s.group.id)).toEqual(["g1"]);

    useAppStore.setState({ ledgerRead: {} });
    const loading = selectGroupListSections(useAppStore.getState());
    expect(loading.active.map((s) => s.group.id)).toEqual(["g1"]);
    expect(loading.archived).toEqual([]);
  });
});

describe("selectExpenseList", () => {
  it("maps ids to summaries in list order, skipping missing ones", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1") },
      expenses: { e1: summary("e1", "g1"), e3: summary("e3", "g1") },
      expenseLists: { g1: { ids: ["e1", "e2", "e3"], cursor: null, complete: false, total: null } },
    });

    expect(selectExpenseList(useAppStore.getState(), "g1").map((row) => row.id)).toEqual(["e1", "e3"]);
  });
});

describe("selectPendingInvitations", () => {
  it("returns groups where the viewer is invited, in groupOrder order", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member("user-2", "accepted"), member("user-1", "invited", "user-2")],
        }),
        g2: snapshot("g2", { members: [member("user-2", "accepted")] }),
        g3: snapshot("g3", {
          members: [member("user-1", "invited", "user-2"), member("user-2", "accepted")],
        }),
      },
      groupOrder: ["g1", "g2", "g3"],
    });

    expect(
      selectPendingInvitations(useAppStore.getState()).map((s) => s.group.id),
    ).toEqual(["g1", "g3"]);
  });

  it("includes invited DMs alongside invited groups, in groupOrder order", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member("user-2", "accepted"), member("user-1", "invited", "user-2")],
        }),
        dm1: snapshot("dm1", {
          members: [member("user-1", "invited", "user-2"), member("user-2", "accepted")],
          group: {
            id: "dm1",
            kind: "dm",
            name: "DM",
            creatorId: "user-2",
            dmUserA: "user-1",
            dmUserB: "user-2",
            ledgerVersion: 1,
            createdAt: "2026-01-01T00:00:00Z",
          },
        }),
        g2: snapshot("g2", { members: [member("user-2", "accepted")] }),
      },
      groupOrder: ["g1", "dm1", "g2"],
    });

    expect(
      selectPendingInvitations(useAppStore.getState()).map((s) => s.group.id),
    ).toEqual(["g1", "dm1"]);
  });

  it("excludes groups where the viewer already accepted", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member("user-1", "accepted"), member("user-2", "accepted")],
        }),
      },
      groupOrder: ["g1"],
    });

    expect(selectPendingInvitations(useAppStore.getState())).toEqual([]);
  });

  it("returns an empty list when there is no viewer", () => {
    useAppStore.setState({
      me: null,
      groups: { g1: snapshot("g1", { members: [member("user-1", "invited", "user-2")] }) },
      groupOrder: ["g1"],
    });

    expect(selectPendingInvitations(useAppStore.getState())).toEqual([]);
  });

  it("returns the cached array while groups identity is unchanged and recomputes on change", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: [member("user-1", "invited", "user-2")] }) },
      groupOrder: ["g1"],
    });

    const first = selectPendingInvitations(useAppStore.getState());
    expect(selectPendingInvitations(useAppStore.getState())).toBe(first);

    useAppStore.setState({
      groups: {
        g1: snapshot("g1", {
          members: [member("user-1", "accepted"), member("user-2", "accepted")],
        }),
      },
    });

    const second = selectPendingInvitations(useAppStore.getState());
    expect(second).not.toBe(first);
    expect(second).toEqual([]);
  });
});

describe("isHistoryPending", () => {
  const sender: UserProfile = {
    id: "user-other",
    handle: "bob",
    name: "Bob Silva",
    avatarUrl: null,
    isBot: false,
  };
  const message: ChatMessage = {
    id: "msg-1",
    clientId: "client-1",
    groupId: "dm-1",
    senderId: sender.id,
    content: "Oi",
    erased: false,
    createdAt: "2026-01-01T10:00:00Z",
    sender,
  };
  const chatWith = (
    status: ConversationState["reconcile"]["status"],
    messages: ChatMessage[] = [],
  ): ConversationState => ({
    messages,
    events: [],
    messageCursor: null,
    messagesComplete: true,
    eventCursor: null,
    eventsComplete: true,
    readWatermark: null,
    reconcile: { status, readableThroughMessageId: null },
  });

  const unreadChat = (
    status: ConversationState["reconcile"]["status"],
    messages: ChatMessage[] = [],
  ): ConversationState => ({ ...chatWith(status, messages), messagesComplete: false, eventsComplete: false });

  it("is pending before any history has been read", () => {
    expect(isHistoryPending(undefined, { status: "idle" })).toBe(true);
  });

  it("is pending while the first read is in flight", () => {
    expect(isHistoryPending(undefined, { status: "loading" })).toBe(true);
  });

  it("is pending while the first reconcile of an empty chat runs", () => {
    expect(isHistoryPending(unreadChat("loading"), { status: "idle" })).toBe(true);
  });

  it("is settled once an empty history has loaded", () => {
    expect(isHistoryPending(chatWith("ready"), { status: "ready" })).toBe(false);
  });

  it("is settled when the history read failed, so the error can show", () => {
    expect(isHistoryPending(undefined, { status: "error", code: "network" })).toBe(false);
    expect(isHistoryPending(unreadChat("error"), { status: "idle" })).toBe(false);
  });

  it("is settled while a chat whose whole history is known reads again", () => {
    expect(isHistoryPending(chatWith("loading"), { status: "loading" })).toBe(false);
  });

  it("is still pending when the only row is the one just sent", () => {
    expect(isHistoryPending(unreadChat("loading", [message]), { status: "loading" })).toBe(true);
  });
});

describe("selectDmMembership", () => {
  const meId = "user-me";
  const dm = (status: string | null): GroupSnapshot => ({
    group: {
      id: "dm-1",
      kind: "dm",
      name: "DM",
      creatorId: "user-other",
      dmUserA: meId,
      dmUserB: "user-other",
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members:
      status === null
        ? []
        : [
            {
              groupId: "dm-1",
              userId: meId,
              status: status as "invited" | "accepted",
              invitedBy: "user-other",
              acceptedAt: null,
              user: { id: meId, handle: "me", name: "Eu", avatarUrl: null, isBot: false },
            },
          ],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    lastEventId: 1,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-01T00:00:00.000Z",
    expenseCount: 0,
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  });

  it("does not call an unread group absent until a read finished", () => {
    expect(selectDmMembership(undefined, meId, { status: "idle" })).toEqual({
      status: "loading",
    });
    expect(selectDmMembership(undefined, meId, { status: "loading" })).toEqual({
      status: "loading",
    });
    expect(selectDmMembership(undefined, meId, { status: "ready" })).toEqual({
      status: "absent",
    });
    expect(
      selectDmMembership(undefined, meId, { status: "error", code: "network" }),
    ).toEqual({ status: "error", code: "network" });
  });

  it("reports the caller's own membership", () => {
    expect(selectDmMembership(dm("accepted"), meId, { status: "ready" })).toEqual({
      status: "accepted",
    });
    expect(selectDmMembership(dm("invited"), meId, { status: "ready" })).toEqual({
      status: "invited",
      invitedBy: "user-other",
    });
  });

  it("never treats missing or malformed membership as accepted", () => {
    expect(selectDmMembership(dm(null), meId, { status: "ready" })).toEqual({
      status: "absent",
    });
    expect(selectDmMembership(dm("bogus"), meId, { status: "ready" })).toEqual({
      status: "absent",
    });
    // Another member's row must not stand in for the caller's.
    expect(selectDmMembership(dm("accepted"), "someone-else", { status: "ready" })).toEqual({
      status: "absent",
    });
  });
});

function dmSnapshot(groupId: string): GroupSnapshot {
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

describe("selectMyExpenseRows", () => {
  it("maps history ids to rows in server order, naming a DM by the counterparty", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1"), dm1: dmSnapshot("dm1") },
      expenses: { e1: summary("e1", "g1"), e2: summary("e2", "dm1") },
      myExpenses: {
        ids: ["e1", "e2"],
        cursor: { createdAt: "2026-01-01T00:00:00Z", id: "e2" },
        complete: false,
        total: 2,
      },
    });

    const rows = selectMyExpenseRows(useAppStore.getState());

    expect(rows.map((row) => row.id)).toEqual(["e1", "e2"]);
    expect(rows[0]?.groupName).toBe("Group g1");
    expect(rows[1]?.groupName).toBe("User user-2");
    expect(rows[0]?.deleted).toBe(false);
  });

  it("keeps the previous array when an unrelated group is patched", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1"), g2: snapshot("g2") },
      expenses: { e1: summary("e1", "g1") },
      myExpenses: { ids: ["e1"], cursor: null, complete: true, total: 1 },
    });
    const before = selectMyExpenseRows(useAppStore.getState());

    // What applyLedgerProjection produces for a refresh of g2: a new record, a new g2
    // snapshot, and a reordered groupOrder. Nothing g1's rows render changed.
    useAppStore.setState({
      groups: {
        g2: { ...snapshot("g2"), lastActivityAt: "2026-02-02T00:00:00Z" },
        g1: useAppStore.getState().groups.g1,
      },
      groupOrder: ["g2", "g1"],
    });

    expect(selectMyExpenseRows(useAppStore.getState())).toBe(before);
  });

  it("recomputes a row when its own expense or group changes", () => {
    const original = snapshot("g1");
    useAppStore.setState({
      me,
      groups: { g1: original },
      expenses: { e1: summary("e1", "g1") },
      myExpenses: { ids: ["e1"], cursor: null, complete: true, total: 1 },
    });
    const before = selectMyExpenseRows(useAppStore.getState());

    useAppStore.setState({
      groups: { g1: { ...original, group: { ...original.group, name: "Renamed" } } },
    });
    const renamed = selectMyExpenseRows(useAppStore.getState());
    expect(renamed).not.toBe(before);
    expect(renamed[0]?.groupName).toBe("Renamed");

    useAppStore.setState({ expenses: { e1: { ...summary("e1", "g1"), title: "Novo título" } } });
    const retitled = selectMyExpenseRows(useAppStore.getState());
    expect(retitled).not.toBe(renamed);
    expect(retitled[0]?.title).toBe("Novo título");
  });

  it("keeps expenses of archived groups and after an unarchive", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", { archivedAt: "2026-01-03T00:00:00Z" }),
      },
      expenses: { e1: summary("e1", "g1"), e2: summary("e2", "g2") },
      myExpenses: { ids: ["e1", "e2"], cursor: null, complete: true, total: 2 },
    });

    expect(selectMyExpenseRows(useAppStore.getState()).map((row) => row.id)).toEqual(["e1", "e2"]);

    useAppStore.setState({
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2"),
      },
    });

    expect(selectMyExpenseRows(useAppStore.getState()).map((row) => row.id)).toEqual(["e1", "e2"]);
  });
});

describe("selectConversationListSections", () => {
  it("builds one active row per conversable group in groupOrder order", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: [member(me.id, "accepted")] }),
        dm1: dmSnapshot("dm1"),
      },
      groupOrder: ["dm1", "g1"],
    });

    const { active, archived, archivedUnreadCount } = selectConversationListSections(
      useAppStore.getState(),
    );

    expect(active.map((row) => row.groupId)).toEqual(["dm1", "g1"]);
    expect(active[0]?.kind).toBe("dm");
    expect(active[0]?.title).toBe("User user-2");
    expect(active[1]?.kind).toBe("group");
    expect(active[1]?.title).toBe("Group g1");
    expect(archived).toEqual([]);
    expect(archivedUnreadCount).toBe(0);
  });

  it("moves archived conversations into the archived section with their unread count", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: [member(me.id, "accepted")], unreadCount: 2 }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          unreadCount: 5,
          archivedAt: "2026-01-03T00:00:00Z",
        }),
        g3: snapshot("g3", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
        dm1: {
          ...dmSnapshot("dm1"),
          archivedAt: "2026-01-04T00:00:00Z",
          balances: [{ kind: "user", participantId: me.id, netCents: 400 }],
        },
      },
      groupOrder: ["g1", "dm1", "g2", "g3"],
      ledgerRead: readyReads("g2", "g3"),
    });

    const { active, archived, archivedUnreadCount } = selectConversationListSections(
      useAppStore.getState(),
    );

    expect(active.map((row) => row.groupId)).toEqual(["g1", "dm1"]);
    expect(archived.map((row) => row.groupId)).toEqual(["g2", "g3"]);
    expect(archivedUnreadCount).toBe(1);
    expect(active[0]?.archiveAction).toBe("archive");
    expect(active[1]?.archiveAction).toBe("unarchive");
    expect(archived[0]?.archiveAction).toBe("unarchive");
    expect(archived[1]?.archiveAction).toBe("unarchive");
  });

  it("keeps an archived conversation active until its money is read and settled", () => {
    useAppStore.setState({
      me,
      groups: { dm1: { ...dmSnapshot("dm1"), archivedAt: "2026-01-04T00:00:00Z" } },
      groupOrder: ["dm1"],
      ledgerRead: readyReads("dm1"),
    });
    const settled = selectConversationListSections(useAppStore.getState());
    expect(settled.archived.map((row) => row.groupId)).toEqual(["dm1"]);

    useAppStore.setState({ ledgerRead: {} });
    const loading = selectConversationListSections(useAppStore.getState());
    expect(loading.active.map((row) => row.groupId)).toEqual(["dm1"]);
    expect(loading.archived).toEqual([]);
  });

  it("returns no rows without a viewer", () => {
    useAppStore.setState({
      me: null,
      groups: { g1: snapshot("g1") },
      groupOrder: ["g1"],
    });

    expect(selectConversationListSections(useAppStore.getState()).active).toEqual([]);
    expect(selectConversationListSections(useAppStore.getState()).archived).toEqual([]);
  });

  it("keeps the sections when a store write touches no group snapshot", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) },
      groupOrder: ["g1"],
    });
    const before = selectConversationListSections(useAppStore.getState());
    expect(before.active).toHaveLength(1);

    useAppStore.setState({ reads: { charges: { status: "ready" } } });

    expect(selectConversationListSections(useAppStore.getState())).toBe(before);
  });

  it("keeps the arrays when groupOrder is rebuilt with identical snapshots", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) },
      groupOrder: ["g1"],
    });
    const before = selectConversationListSections(useAppStore.getState());

    const state = useAppStore.getState();
    useAppStore.setState({ groups: { ...state.groups }, groupOrder: ["g1"] });

    expect(selectConversationListSections(useAppStore.getState())).toBe(before);
  });

  it("rebuilds only the changed conversation's row", () => {
    const original = snapshot("g1", { members: [member(me.id, "accepted")] });
    const other = snapshot("g2", { members: [member(me.id, "accepted")] });
    useAppStore.setState({
      me,
      groups: { g1: original, g2: other },
      groupOrder: ["g1", "g2"],
    });
    const before = selectConversationListSections(useAppStore.getState());

    useAppStore.setState({
      groups: {
        g1: { ...original, unreadCount: 7 },
        g2: useAppStore.getState().groups.g2,
      },
    });
    const after = selectConversationListSections(useAppStore.getState());

    expect(after.active).not.toBe(before.active);
    expect(after.active[0]?.unreadCount).toBe(7);
    expect(after.active[1]).toBe(before.active[1]);
  });

  it("leaves a row's net balance unknown until its group's money is ready", () => {
    const dm = { ...dmSnapshot("dm1"), balances: [balance(me.id, -400), balance("user-2", 400)] };
    const other = snapshot("g1", { members: [member(me.id, "accepted")] });
    useAppStore.setState({ me, groups: { dm1: dm, g1: other }, groupOrder: ["dm1", "g1"], ledgerRead: readyReads("g1") });
    const before = selectConversationListSections(useAppStore.getState());
    expect(before.active[0]?.netCents).toBeNull();

    useAppStore.setState({ ledgerRead: readyReads("dm1", "g1") });
    const after = selectConversationListSections(useAppStore.getState());

    expect(after.active[0]?.netCents).toBe(-400);
    expect(after.active[1]).toBe(before.active[1]);
  });
});

describe("selectHomeRecentBills", () => {
  it("returns the first non-deleted bills with formatted dates and dm names", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1"), dm1: dmSnapshot("dm1") },
      expenses: {
        e1: summary("e1", "g1"),
        e2: summary("e2", "dm1"),
        e3: { ...summary("e3", "g1"), status: "deleted" as const },
      },
      myExpenses: { ids: ["e3", "e1", "e2"], cursor: null, complete: true, total: 3 },
    });

    const bills = selectHomeRecentBills(useAppStore.getState());

    expect(bills.map((bill) => bill.id)).toEqual(["e1", "e2"]);
    expect(bills[0]).toMatchObject({ title: "Expense e1", occurredOn: "01/01/2026", groupName: "Group g1" });
    expect(bills[1]?.groupName).toBe("User user-2");
  });

  it("keeps the array across store writes it does not read", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1") },
      expenses: { e1: summary("e1", "g1") },
      myExpenses: { ids: ["e1"], cursor: null, complete: true, total: 1 },
    });
    const before = selectHomeRecentBills(useAppStore.getState());

    useAppStore.setState({ activityViewedAt: { [me.id]: "2026-02-01T00:00:00Z" } });
    expect(selectHomeRecentBills(useAppStore.getState())).toBe(before);
  });

  it("recomputes when the history or its expenses change", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1") },
      expenses: { e1: summary("e1", "g1") },
      myExpenses: { ids: ["e1"], cursor: null, complete: true, total: 1 },
    });
    const before = selectHomeRecentBills(useAppStore.getState());

    useAppStore.setState({
      expenses: { e1: summary("e1", "g1"), e2: summary("e2", "g1") },
      myExpenses: { ids: ["e2", "e1"], cursor: null, complete: true, total: 2 },
    });
    const after = selectHomeRecentBills(useAppStore.getState());

    expect(after).not.toBe(before);
    expect(after.map((bill) => bill.id)).toEqual(["e2", "e1"]);
  });

  it("skips bills from archived groups, filling from the remaining history", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      expenses: { e1: summary("e1", "g2"), e2: summary("e2", "g1") },
      myExpenses: { ids: ["e1", "e2"], cursor: null, complete: true, total: 2 },
      ledgerRead: readyReads("g2"),
    });

    expect(selectHomeRecentBills(useAppStore.getState()).map((bill) => bill.id)).toEqual(["e2"]);
  });

  it("shows bills of an archived group again while its money is loading or unsettled", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      expenses: { e1: summary("e1", "g2"), e2: summary("e2", "g1") },
      myExpenses: { ids: ["e1", "e2"], cursor: null, complete: true, total: 2 },
      ledgerRead: readyReads("g2"),
    });
    expect(selectHomeRecentBills(useAppStore.getState()).map((bill) => bill.id)).toEqual(["e2"]);

    useAppStore.setState({ ledgerRead: {} });
    expect(selectHomeRecentBills(useAppStore.getState()).map((bill) => bill.id)).toEqual([
      "e1",
      "e2",
    ]);

    useAppStore.setState({
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
          balances: [balance(me.id, -400)],
        }),
      },
      ledgerRead: readyReads("g2"),
    });
    expect(selectHomeRecentBills(useAppStore.getState()).map((bill) => bill.id)).toEqual([
      "e1",
      "e2",
    ]);
  });
});

describe("formatOccurredOn", () => {
  it("formats yyyy-mm-dd as dd/mm/yyyy", () => {
    expect(formatOccurredOn("2026-09-17")).toBe("17/09/2026");
  });

  it("returns the original string when it is not a calendar date", () => {
    expect(formatOccurredOn("invalid")).toBe("invalid");
  });
});

describe("groupNameOf", () => {
  it("returns an empty string without a snapshot", () => {
    expect(groupNameOf(undefined, me.id)).toBe("");
  });

  it("names a DM by the counterparty and a group by its own name", () => {
    expect(groupNameOf(dmSnapshot("dm1"), me.id)).toBe("User user-2");
    expect(groupNameOf(snapshot("g1"), me.id)).toBe("Group g1");
  });

  it("names a DM by the counterparty projection when the membership is gone", () => {
    const retained = snapshot("dm2", {
      group: {
        id: "dm2",
        kind: "dm",
        name: "",
        creatorId: me.id,
        dmUserA: me.id,
        dmUserB: "user-gone",
        ledgerVersion: 1,
        createdAt: "2026-01-01T00:00:00Z",
      },
      dmState: "normal",
      dmCounterparty: { id: "user-gone", handle: "gone", name: "Conta excluída", avatarUrl: null, isBot: false },
      members: [member(me.id, "accepted")],
    });
    expect(groupNameOf(retained, me.id)).toBe("Conta excluída");
  });
});

describe("selectRecentBills", () => {
  it("returns up to the limit of active expenses, skipping deleted ones", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1") },
      expenses: {
        e1: summary("e1", "g1"),
        e2: { ...summary("e2", "g1"), status: "deleted" as const },
        e3: summary("e3", "g1"),
        e4: summary("e4", "g1"),
        e5: summary("e5", "g1"),
      },
      myExpenses: { ids: ["e1", "e2", "e3", "e4", "e5"], cursor: null, complete: true, total: 5 },
    });

    const recent = selectRecentBills(useAppStore.getState(), 3);

    expect(recent.map((bill) => bill.title)).toEqual([
      "Expense e1",
      "Expense e3",
      "Expense e4",
    ]);
    expect(recent[0]?.occurredOn).toBe("01/01/2026");
    expect(recent[0]?.groupName).toBe("Group g1");
  });

  it("returns nothing without a viewer", () => {
    useAppStore.setState({
      me: null,
      groups: { g1: snapshot("g1") },
      expenses: { e1: summary("e1", "g1") },
      myExpenses: { ids: ["e1"], cursor: null, complete: true, total: 1 },
    });

    expect(selectRecentBills(useAppStore.getState(), 3)).toEqual([]);
  });
});

describe("selectVisibleActivityEvents", () => {
  function event(id: number, groupId: string): GroupEvent {
    return {
      id,
      groupId,
      actorId: null,
      kind: "expense_created",
      expenseId: null,
      settlementId: null,
      subjectUserId: null,
      payload: {},
      createdAt: "2026-01-02T00:00:00Z",
      actor: null,
      expenseTitle: null,
    };
  }

  it("drops events whose group is archived and keeps the rest in order", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      ledgerRead: readyReads("g2"),
      activity: {
        items: [event(1, "g2"), event(2, "g1"), event(3, "g2"), event(4, "g1")],
        oldestId: 1,
        complete: true,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });

    expect(selectVisibleActivityEvents(useAppStore.getState()).map((e) => e.id)).toEqual([2, 4]);
  });

  it("shows events of an archived group again while its money is loading", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      ledgerRead: readyReads("g2"),
      activity: {
        items: [event(1, "g2"), event(2, "g1")],
        oldestId: 1,
        complete: true,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });
    expect(selectVisibleActivityEvents(useAppStore.getState()).map((e) => e.id)).toEqual([2]);

    useAppStore.setState({ ledgerRead: {} });
    expect(selectVisibleActivityEvents(useAppStore.getState()).map((e) => e.id)).toEqual([1, 2]);
  });

  it("keeps events for groups missing from the store", () => {
    useAppStore.setState({
      me,
      groups: {},
      activity: {
        items: [event(9, "unknown")],
        oldestId: 9,
        complete: true,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });

    expect(selectVisibleActivityEvents(useAppStore.getState()).map((e) => e.id)).toEqual([9]);
  });

  it("keeps the array while activity items and groups are unchanged", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1") },
      activity: {
        items: [event(1, "g1")],
        oldestId: 1,
        complete: true,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });
    const before = selectVisibleActivityEvents(useAppStore.getState());

    useAppStore.setState({ activityViewedAt: { [me.id]: "2026-02-01T00:00:00Z" } });

    expect(selectVisibleActivityEvents(useAppStore.getState())).toBe(before);
  });

  it("keeps the array when an unrelated group refresh replaces the groups record", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      ledgerRead: readyReads("g2"),
      activity: {
        items: [event(1, "g2"), event(2, "g1")],
        oldestId: 1,
        complete: true,
        read: { status: "ready" },
        readIds: [],
        dismissedIds: [],
      },
    });
    const before = selectVisibleActivityEvents(useAppStore.getState());

    useAppStore.setState({
      groups: {
        g1: snapshot("g1", { unreadCount: 3 }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
    });

    expect(selectVisibleActivityEvents(useAppStore.getState())).toBe(before);

    useAppStore.setState({
      groups: {
        g1: snapshot("g1", { unreadCount: 3 }),
        g2: snapshot("g2"),
      },
    });

    expect(selectVisibleActivityEvents(useAppStore.getState()).map((e) => e.id)).toEqual([1, 2]);
  });
});

describe("selectKnownUser", () => {
  it("prefers the current member profile over a former-member copy", () => {
    const currentProfile: UserProfile = { id: "user-2", handle: "bob", name: "Bob Atual", avatarUrl: null, isBot: false };
    const formerCopy: UserProfile = { id: "user-2", handle: "bob", name: "Bob Antigo", avatarUrl: null, isBot: false };
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: [member(me.id, "accepted")], formerGuests: [], formerMembers: [formerCopy] }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted"), { ...member("user-2", "accepted"), user: currentProfile }],
        }),
      },
      groupOrder: ["g1", "g2"],
    });

    expect(selectKnownUser(useAppStore.getState(), "user-2")).toBe(currentProfile);
  });

  it("resolves a DM counterparty missing from the member rows", () => {
    const counterparty: UserProfile = { id: "user-2", handle: "bob", name: "Bob", avatarUrl: null, isBot: false };
    useAppStore.setState({
      me,
      groups: {
        dm1: { ...dmSnapshot("dm1"), dmCounterparty: counterparty, members: [member(me.id, "accepted")] },
      },
      groupOrder: ["dm1"],
    });

    expect(selectKnownUser(useAppStore.getState(), "user-2")).toBe(counterparty);
  });

  it("falls back to blockedUsers when no group knows the user", () => {
    const blockedProfile: UserProfile = { id: "user-9", handle: "mala", name: "Mala", avatarUrl: null, isBot: false };
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) },
      groupOrder: ["g1"],
      blockedUsers: [blockedProfile],
    });

    expect(selectKnownUser(useAppStore.getState(), "user-9")).toBe(blockedProfile);
  });

  it("returns null for an unknown user", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member(me.id, "accepted")],
          formerGuests: [],
          formerMembers: [member("user-3", "accepted").user],
        }),
      },
      groupOrder: ["g1"],
    });

    expect(selectKnownUser(useAppStore.getState(), "stranger")).toBeNull();
  });
});

describe("sharedGroupsWith", () => {
  it("keeps kind-group snapshots where both are accepted, in groupOrder order", () => {
    const groups = {
      g1: snapshot("g1", { members: [member(me.id, "accepted"), member("user-2", "accepted")] }),
      g2: snapshot("g2", { members: [member(me.id, "accepted"), member("user-2", "invited", me.id)] }),
      g3: snapshot("g3", { members: [member(me.id, "accepted"), member("user-2", "accepted")] }),
      g4: snapshot("g4", { members: [member(me.id, "accepted")] }),
      dm1: dmSnapshot("dm1"),
    };
    useAppStore.setState({ me, groups, groupOrder: ["g3", "dm1", "g1", "g2", "g4"] });

    const state = useAppStore.getState();
    expect(sharedGroupsWith(state.groups, state.groupOrder, me.id, "user-2").map((s) => s.group.id)).toEqual(["g3", "g1"]);
  });

  it("returns nothing when the other user shares no accepted group", () => {
    const groups = { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) };
    useAppStore.setState({ me, groups, groupOrder: ["g1"] });

    const state = useAppStore.getState();
    expect(sharedGroupsWith(state.groups, state.groupOrder, me.id, "user-2")).toEqual([]);
  });
});

describe("rankKnownPeople", () => {
  it("excludes the viewer, blocked users and invited group members", () => {
    const groups = {
      g1: snapshot("g1", {
        members: [
          member(me.id, "accepted"),
          member("user-2", "accepted"),
          member("user-3", "invited", me.id),
        ],
      }),
      g2: snapshot("g2", { members: [member(me.id, "accepted"), member("user-4", "accepted")] }),
    };
    useAppStore.setState({
      me,
      groups,
      groupOrder: ["g1", "g2"],
      blockedUsers: [member("user-4", "accepted").user],
    });

    const state = useAppStore.getState();
    expect(
      rankKnownPeople(state.groups, state.groupOrder, me.id, state.blockedUsers).map((p) => p.id),
    ).toEqual(["user-2"]);
  });

  it("includes a DM counterparty regardless of member status, falling back to dmCounterparty", () => {
    const groups = {
      dm1: dmSnapshotWith("dm1", [member(me.id, "accepted"), member("user-2", "invited", me.id)]),
      dm2: snapshot("dm2", {
        group: {
          id: "dm2",
          kind: "dm",
          name: "",
          creatorId: me.id,
          dmUserA: me.id,
          dmUserB: "user-5",
          ledgerVersion: 1,
          createdAt: "2026-01-01T00:00:00Z",
        },
        members: [member(me.id, "accepted")],
        dmState: "normal",
        dmCounterparty: namedMember("user-5", "invited", me.id).user,
      }),
    };
    useAppStore.setState({ me, groups, groupOrder: ["dm1", "dm2"] });

    const state = useAppStore.getState();
    expect(
      rankKnownPeople(state.groups, state.groupOrder, me.id, state.blockedUsers).map((p) => p.id),
    ).toEqual(["user-2", "user-5"]);
  });

  it("skips snapshots where the viewer is only invited", () => {
    const groups = {
      g1: snapshot("g1", {
        members: [member(me.id, "invited", "user-2"), member("user-3", "accepted")],
      }),
      g2: snapshot("g2", { members: [member(me.id, "accepted"), member("user-2", "accepted")] }),
    };
    useAppStore.setState({ me, groups, groupOrder: ["g1", "g2"] });

    const state = useAppStore.getState();
    expect(
      rankKnownPeople(state.groups, state.groupOrder, me.id, state.blockedUsers).map((p) => p.id),
    ).toEqual(["user-2"]);
  });

  it("orders by most recent snapshot first, then pt-BR name within one snapshot", () => {
    const groups = {
      g1: snapshot("g1", {
        members: [
          member(me.id, "accepted"),
          namedMember("user-3", "accepted", "Zeca"),
          namedMember("user-4", "accepted", "Áquila"),
        ],
      }),
      g2: snapshot("g2", { members: [member(me.id, "accepted"), member("user-2", "accepted")] }),
    };
    useAppStore.setState({ me, groups, groupOrder: ["g2", "g1"] });

    const state = useAppStore.getState();
    expect(
      rankKnownPeople(state.groups, state.groupOrder, me.id, state.blockedUsers).map((p) => p.id),
    ).toEqual(["user-2", "user-4", "user-3"]);
  });

  it("counts shared snapshots within a first-seen snapshot, once per person, with the most recent profile", () => {
    const groups = {
      g1: snapshot("g1", {
        members: [member(me.id, "accepted"), namedMember("user-2", "accepted", "Dandara Nóbrega")],
      }),
      g2: snapshot("g2", {
        members: [
          member(me.id, "accepted"),
          member("user-2", "accepted"),
          member("user-3", "accepted"),
        ],
      }),
    };
    useAppStore.setState({ me, groups, groupOrder: ["g2", "g1"] });

    const state = useAppStore.getState();
    const ranked = rankKnownPeople(state.groups, state.groupOrder, me.id, state.blockedUsers);
    expect(ranked.map((p) => p.id)).toEqual(["user-2", "user-3"]);
    expect(ranked[0]).toEqual(member("user-2", "accepted").user);
  });
});

describe("selectRecordedExpenseDetail", () => {
  const detail = makeExpenseDetail({ expense: { lastRecordedVersionNo: 5 } });

  function healthAt(lastRecordedVersionNo: number) {
    return {
      invalidLatest: false,
      unsupported: false,
      contentInconsistent: false,
      chainValid: true,
      lastRecordedVersionNo,
    };
  }

  it("returns the detail when health records the same version", () => {
    expect(
      selectRecordedExpenseDetail(
        { expenseDetails: { e1: detail }, expenseHealth: { e1: healthAt(5) } },
        "e1",
      ),
    ).toBe(detail);
  });

  it("refuses a detail that health has moved past", () => {
    expect(
      selectRecordedExpenseDetail(
        { expenseDetails: { e1: detail }, expenseHealth: { e1: healthAt(6) } },
        "e1",
      ),
    ).toBeNull();
  });

  it("refuses a detail without a read health or without the detail itself", () => {
    expect(
      selectRecordedExpenseDetail({ expenseDetails: {}, expenseHealth: { e1: healthAt(5) } }, "e1"),
    ).toBeNull();
    expect(
      selectRecordedExpenseDetail({ expenseDetails: { e1: detail }, expenseHealth: {} }, "e1"),
    ).toBeNull();
  });
});
