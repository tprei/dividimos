import { beforeEach, describe, expect, it } from "vitest";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { BalanceRow } from "@/ledger/domain/balances";
import type { Me } from "@/people/domain/person";
import type { UserProfile } from "@/people/domain/person";
import { useAppStore } from "@/stores/app-store";
import { debtRowsForGroup, departedCounterpartyLabel, personDebtRows, selectDebtRows, selectOutstandingCents } from "./debt-rows";
import type { DebtRow } from "./debt-rows";

const me: Me = {
  id: "user-1",
  handle: "alice",
  name: "Alice",
  avatarUrl: "https://example.com/alice.png",
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

function profile(id: string, name: string, avatarUrl: string | null): UserProfile {
  return { id, handle: name.toLowerCase(), name, avatarUrl, isBot: false };
}

function balance(kind: BalanceRow["kind"], participantId: string, netCents: number): BalanceRow {
  return { kind, participantId, netCents };
}

function snapshot(
  groupId: string,
  overrides: Partial<Omit<GroupSnapshot, "group">> & { group?: Partial<GroupSnapshot["group"]> } = {},
): GroupSnapshot {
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
    dmCounterparty: null,
    dmState: "normal",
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

const carol: UserProfile = profile("user-2", "Carol Souza", "https://example.com/carol.png");
const dave: UserProfile = profile("user-3", "Dave Lima", null);
const READY: LedgerReadStatus = { kind: "ready", lastSeq: 1 };

beforeEach(() => {
  useAppStore.getState().reset();
});

describe("debtRowsForGroup", () => {
  it("builds rows for me from minimized transfers, resolving users and guests", () => {
    const group = snapshot("g1", {
      members: [
        { groupId: "g1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
        { groupId: "g1", userId: carol.id, status: "accepted", invitedBy: null, acceptedAt: null, user: carol },
      ],
      balances: [
        balance("user", me.id, -8000),
        balance("user", carol.id, 5000),
        balance("guest", "guest-1", 3000),
      ],
      guests: [{ id: "guest-1", displayName: "Bruno Convidado", expenseId: "e1" }],
    });

    const rows = debtRowsForGroup(group, me.id);

    expect(rows).toEqual([
      {
        groupId: "g1",
        groupName: "Group g1",
        isDm: false,
        counterpartyKind: "user",
        counterpartyId: carol.id,
        counterpartyName: "Carol Souza",
        counterpartyHandle: carol.handle,
        counterpartyAvatarUrl: carol.avatarUrl,
        counterpartyDeparted: false,
        amountCents: 5000,
        direction: "owes",
      },
      {
        groupId: "g1",
        groupName: "Group g1",
        isDm: false,
        counterpartyKind: "guest",
        counterpartyId: "guest-1",
        counterpartyName: "Bruno Convidado",
        counterpartyHandle: null,
        counterpartyAvatarUrl: null,
        counterpartyDeparted: false,
        amountCents: 3000,
        direction: "owes",
      },
    ]);
  });

  it("marks rows owed when the counterparty pays me", () => {
    const group = snapshot("g2", {
      members: [
        { groupId: "g2", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
        { groupId: "g2", userId: dave.id, status: "accepted", invitedBy: null, acceptedAt: null, user: dave },
      ],
      balances: [balance("user", me.id, 2000), balance("user", dave.id, -2000)],
    });

    expect(debtRowsForGroup(group, me.id)).toEqual([
      {
        groupId: "g2",
        groupName: "Group g2",
        isDm: false,
        counterpartyKind: "user",
        counterpartyId: dave.id,
        counterpartyName: "Dave Lima",
        counterpartyHandle: dave.handle,
        counterpartyAvatarUrl: null,
        counterpartyDeparted: false,
        amountCents: 2000,
        direction: "owed",
      },
    ]);
  });

  it("skips invited counterparties while keeping accepted ones", () => {
    const group = snapshot("g4", {
      members: [
        { groupId: "g4", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
        { groupId: "g4", userId: carol.id, status: "invited", invitedBy: me.id, acceptedAt: null, user: carol },
        { groupId: "g4", userId: dave.id, status: "accepted", invitedBy: null, acceptedAt: null, user: dave },
      ],
      balances: [
        balance("user", me.id, -6000),
        balance("user", carol.id, 3000),
        balance("user", dave.id, 3000),
      ],
    });

    expect(debtRowsForGroup(group, me.id)).toEqual([
      {
        groupId: "g4",
        groupName: "Group g4",
        isDm: false,
        counterpartyKind: "user",
        counterpartyId: dave.id,
        counterpartyName: "Dave Lima",
        counterpartyHandle: dave.handle,
        counterpartyAvatarUrl: null,
        counterpartyDeparted: false,
        amountCents: 3000,
        direction: "owes",
      },
    ]);
  });

  it("names a DM row after the counterparty", () => {
    const group = snapshot("dm-1", {
      group: { kind: "dm", name: "", dmUserA: me.id, dmUserB: carol.id },
      members: [
        { groupId: "dm-1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
        { groupId: "dm-1", userId: carol.id, status: "accepted", invitedBy: null, acceptedAt: null, user: carol },
      ],
      balances: [balance("user", me.id, -1000), balance("user", carol.id, 1000)],
    });

    const rows = debtRowsForGroup(group, me.id);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.groupName).toBe("Carol Souza");
    expect(rows[0]?.isDm).toBe(true);
  });

  it("returns no rows for transfers that do not involve me", () => {
    const group = snapshot("g3", {
      members: [
        { groupId: "g3", userId: carol.id, status: "accepted", invitedBy: null, acceptedAt: null, user: carol },
        { groupId: "g3", userId: dave.id, status: "accepted", invitedBy: null, acceptedAt: null, user: dave },
      ],
      balances: [balance("user", carol.id, -700), balance("user", dave.id, 700)],
    });

    expect(debtRowsForGroup(group, me.id)).toEqual([]);
  });

  it("resolves a former member counterparty and marks it departed", () => {
    const group = snapshot("g5", {
      members: [
        { groupId: "g5", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
      ],
      balances: [balance("user", me.id, -4143), balance("user", carol.id, 4143)],
      formerMembers: [carol],
    });

    expect(debtRowsForGroup(group, me.id)).toEqual([
      {
        groupId: "g5",
        groupName: "Group g5",
        isDm: false,
        counterpartyKind: "user",
        counterpartyId: carol.id,
        counterpartyName: "Carol Souza",
        counterpartyHandle: carol.handle,
        counterpartyAvatarUrl: carol.avatarUrl,
        counterpartyDeparted: true,
        amountCents: 4143,
        direction: "owes",
      },
    ]);
  });

  it("keeps a former guest's nonzero balance and marks it as frozen", () => {
    const group = snapshot("g6", {
      members: [
        { groupId: "g6", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
      ],
      balances: [balance("user", me.id, -4143), balance("guest", "guest-ana", 4143)],
      formerGuests: [{ id: "guest-ana", displayName: "Ana Antiga", expenseId: "exp-1" }],
    });

    expect(debtRowsForGroup(group, me.id)).toEqual([
      {
        groupId: "g6",
        groupName: "Group g6",
        isDm: false,
        counterpartyKind: "guest",
        counterpartyId: "guest-ana",
        counterpartyName: "Ana Antiga",
        counterpartyHandle: null,
        counterpartyAvatarUrl: null,
        counterpartyDeparted: false,
        counterpartyFormerGuest: true,
        amountCents: 4143,
        direction: "owes",
      },
    ]);
  });
});

describe("selectDebtRows", () => {
  it("collects rows across groupOrder and returns the cached array while groups are unchanged", () => {
    const g1 = snapshot("g1", {
      members: [
        { groupId: "g1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
        { groupId: "g1", userId: carol.id, status: "accepted", invitedBy: null, acceptedAt: null, user: carol },
      ],
      balances: [balance("user", me.id, -500), balance("user", carol.id, 500)],
    });
    const g2 = snapshot("g2", {
      members: [
        { groupId: "g2", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
        { groupId: "g2", userId: dave.id, status: "accepted", invitedBy: null, acceptedAt: null, user: dave },
      ],
      balances: [balance("user", me.id, 300), balance("user", dave.id, -300)],
    });
    useAppStore.setState({ me, groups: { g1, g2 }, groupOrder: ["g1", "g2"], ledgerRead: { g1: READY, g2: READY } });

    const rows = selectDebtRows(useAppStore.getState());

    expect(rows.map((row) => [row.groupId, row.direction, row.amountCents])).toEqual([
      ["g1", "owes", 500],
      ["g2", "owed", 300],
    ]);
    expect(selectDebtRows(useAppStore.getState())).toBe(rows);

    useAppStore.setState({
      groups: {
        g1: snapshot("g1", {
          members: [
            { groupId: "g1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
            { groupId: "g1", userId: carol.id, status: "accepted", invitedBy: null, acceptedAt: null, user: carol },
          ],
          balances: [balance("user", me.id, -100), balance("user", carol.id, 100)],
        }),
      },
      groupOrder: ["g1"],
    });
    expect(selectDebtRows(useAppStore.getState())).toEqual([
      expect.objectContaining({ groupId: "g1", amountCents: 100, direction: "owes" }),
    ]);
  });

  it("keeps only groups whose money is ready and rebuilds when a read finishes", () => {
    const owedByCarol = (groupId: string, cents: number) =>
      snapshot(groupId, {
        members: [
          { groupId, userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
          { groupId, userId: carol.id, status: "accepted", invitedBy: null, acceptedAt: null, user: carol },
        ],
        balances: [balance("user", me.id, cents), balance("user", carol.id, -cents)],
      });
    useAppStore.setState({
      me,
      groups: { g1: owedByCarol("g1", 100), g2: owedByCarol("g2", 200), g3: owedByCarol("g3", 300), g4: owedByCarol("g4", 400) },
      groupOrder: ["g1", "g2", "g3", "g4"],
      ledgerRead: { g1: READY, g2: { kind: "locked", blockedAtSeq: 2 }, g3: { kind: "error", code: "network" } },
    });

    expect(selectDebtRows(useAppStore.getState()).map((row) => row.groupId)).toEqual(["g1"]);

    useAppStore.setState({ ledgerRead: { g1: READY, g2: READY, g3: READY, g4: READY } });
    expect(selectDebtRows(useAppStore.getState()).map((row) => row.groupId)).toEqual(["g1", "g2", "g3", "g4"]);
  });
});

describe("personDebtRows", () => {
  it("nets owed minus owes across groups and keeps only the person's user rows", () => {
    const rows: DebtRow[] = [
      {
        groupId: "g1",
        groupName: "Group g1",
        isDm: false,
        counterpartyKind: "user",
        counterpartyId: carol.id,
        counterpartyName: carol.name,
        counterpartyHandle: carol.handle,
        counterpartyAvatarUrl: carol.avatarUrl,
        counterpartyDeparted: false,
        amountCents: 5000,
        direction: "owed",
      },
      {
        groupId: "dm-1",
        groupName: carol.name,
        isDm: true,
        counterpartyKind: "user",
        counterpartyId: carol.id,
        counterpartyName: carol.name,
        counterpartyHandle: carol.handle,
        counterpartyAvatarUrl: carol.avatarUrl,
        counterpartyDeparted: false,
        amountCents: 2000,
        direction: "owes",
      },
      {
        groupId: "g1",
        groupName: "Group g1",
        isDm: false,
        counterpartyKind: "guest",
        counterpartyId: "guest-1",
        counterpartyName: "Bruno Convidado",
        counterpartyHandle: null,
        counterpartyAvatarUrl: null,
        counterpartyDeparted: false,
        amountCents: 9000,
        direction: "owed",
      },
      {
        groupId: "g2",
        groupName: "Group g2",
        isDm: false,
        counterpartyKind: "user",
        counterpartyId: dave.id,
        counterpartyName: dave.name,
        counterpartyHandle: dave.handle,
        counterpartyAvatarUrl: null,
        counterpartyDeparted: false,
        amountCents: 7000,
        direction: "owed",
      },
    ];

    const result = personDebtRows(rows, carol.id);

    expect(result.netCents).toBe(3000);
    expect(result.rows).toEqual([rows[0], rows[1]]);
  });
});

describe("selectOutstandingCents", () => {
  it("caps at the smaller raw net in the payer-to-recipient direction", () => {
    useAppStore.setState({
      groups: {
        g1: snapshot("g1", {
          balances: [balance("user", me.id, -500), balance("user", carol.id, 500)],
        }),
      },
    });

    expect(selectOutstandingCents(useAppStore.getState(), "g1", me.id, carol.id)).toBe(500);
    expect(selectOutstandingCents(useAppStore.getState(), "g1", carol.id, me.id)).toBe(0);
  });

  it("returns 0 once the pair settled or the group is unknown", () => {
    useAppStore.setState({
      groups: {
        g1: snapshot("g1", {
          balances: [balance("user", me.id, 0), balance("user", carol.id, 0)],
        }),
      },
    });

    expect(selectOutstandingCents(useAppStore.getState(), "g1", me.id, carol.id)).toBe(0);
    expect(selectOutstandingCents(useAppStore.getState(), "missing", me.id, carol.id)).toBe(0);
  });

  it("follows a partially settled debt", () => {
    useAppStore.setState({
      groups: {
        g1: snapshot("g1", {
          balances: [balance("user", me.id, -200), balance("user", carol.id, 200)],
        }),
      },
    });

    expect(selectOutstandingCents(useAppStore.getState(), "g1", me.id, carol.id)).toBe(200);
  });

  it("stays outstanding when a reroute dissolves the minimized pair edge", () => {
    // The minimized graph pairs D→B 150 and A→C 50, so no A→B edge exists,
    // yet the RPC still accepts A paying B up to min(50, 150).
    useAppStore.setState({
      groups: {
        g1: snapshot("g1", {
          balances: [
            balance("user", "user-a", -50),
            balance("user", "user-b", 150),
            balance("user", "user-c", 50),
            balance("user", "user-d", -150),
          ],
        }),
      },
    });

    expect(selectOutstandingCents(useAppStore.getState(), "g1", "user-a", "user-b")).toBe(50);
  });

  it("caps at the net even where the minimized edge is smaller", () => {
    // The graph pairs A→C 100, B→C 50, B→D 50, but B may pay C up to
    // min(-net(B), net(C)) like the RPC allows.
    useAppStore.setState({
      groups: {
        g1: snapshot("g1", {
          balances: [
            balance("user", "user-a", -100),
            balance("user", "user-b", -100),
            balance("user", "user-c", 150),
            balance("user", "user-d", 50),
          ],
        }),
      },
    });

    expect(selectOutstandingCents(useAppStore.getState(), "g1", "user-b", "user-c")).toBe(100);
  });

  it("ignores guest nets like the settlement RPC", () => {
    useAppStore.setState({
      groups: {
        g1: snapshot("g1", {
          balances: [balance("user", me.id, -100), balance("guest", "guest-1", 100)],
        }),
      },
    });

    expect(selectOutstandingCents(useAppStore.getState(), "g1", me.id, "guest-1")).toBe(0);
  });
});

describe("departedCounterpartyLabel", () => {
  it("joins the departed counterparties and is undefined when nobody departed", () => {
    const departed = snapshot("g1", {
      members: [
        { groupId: "g1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
      ],
      balances: [
        balance("user", me.id, -8000),
        balance("user", carol.id, 5000),
        balance("user", dave.id, 3000),
      ],
      formerMembers: [carol, dave],
    });
    const active = snapshot("g1", {
      members: [
        { groupId: "g1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: null, user: me },
        { groupId: "g1", userId: carol.id, status: "accepted", invitedBy: null, acceptedAt: null, user: carol },
      ],
      balances: [balance("user", me.id, -1000), balance("user", carol.id, 1000)],
      formerMembers: [],
    });

    expect(departedCounterpartyLabel(debtRowsForGroup(departed, me.id))).toBe(
      "Carol Souza · saiu do grupo; Dave Lima · saiu do grupo",
    );
    expect(departedCounterpartyLabel(debtRowsForGroup(active, me.id))).toBeUndefined();
  });
});
