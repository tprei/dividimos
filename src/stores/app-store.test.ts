import { conversationState, metadataOfSnapshot, type OpenedGroupMetadata, summaryFromDetail } from "./app-store-merge";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";
import { createIdbStorage } from "@/lib/idb-storage";
import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";
import type {
  ChatMessage,
  ExpenseDetail,
  ExpenseReadHealth,
  ExpenseSummary,
  GroupEvent,
  GroupSnapshot,
  Me,
  Settlement,
  VendorCharge,
} from "@/types/ledger";
import type {
  OpenAssignmentRoom,
  OpenedAssignmentRoomSummary,
} from "@/types/assignment-room";
import { migrateAppState, settlementReadKey, useAppStore, type AppState } from "./app-store";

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

function summary(
  id: string,
  groupId: string,
  createdAt: string,
  overrides: Partial<ExpenseSummary> = {},
): ExpenseSummary {
  return {
    id,
    groupId,
    creatorId: me.id,
    status: "active",
    occurredOn: "2026-01-01",
    createdAt,
    versionNo: 1,
    title: `Expense ${id}`,
    merchantName: null,
    expenseType: "single_amount",
    totalCents: 1000,
    myShareCents: 1000,
    myPaidCents: 0,
    participantCount: 1,
    ...overrides,
  };
}

function recentExpenses(count: number, groupId: string): ExpenseSummary[] {
  return Array.from({ length: count }, (_, i) =>
    summary(`e${i + 1}`, groupId, `2026-01-01T00:00:${String(60 - i).padStart(2, "0")}Z`),
  );
}

function snapshot(
  groupId: string,
  recent: ExpenseSummary[],
  overrides: Partial<GroupSnapshot> = {},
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
    recentExpenses: recent,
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

function message(id: string, clientId: string, createdAt: string): Extract<ChatMessage, { content: string }> {
  return { id, clientId, groupId: "g1", senderId: me.id, content: `msg ${id}`, erased: false, createdAt, sender: me };
}

function event(id: number, createdAt: string): GroupEvent {
  return {
    id,
    groupId: "g1",
    actorId: null,
    kind: "expense_created",
    expenseId: null,
    settlementId: null,
    subjectUserId: null,
    payload: {},
    createdAt,
    actor: null,
    expenseTitle: null,
  };
}

function detail(expenseId: string, groupId = "g1"): ExpenseDetail {
  const version = {
    expenseId,
    versionNo: 1,
    authorId: me.id,
    createdAt: "2026-01-01T00:00:00Z",
    occurredOn: "2026-01-01",
    title: "T",
    merchantName: null,
    expenseType: "single_amount" as const,
    totalCents: 1000,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    payload: { items: [], participants: [], shares: [], payers: [], itemAssignments: null },
    changeSummary: null,
  };
  return {
    expense: {
      id: expenseId,
      groupId,
      creatorId: me.id,
      status: "active",
      currentVersionNo: 1,
      lastRecordedVersionNo: 1,
      occurredOn: "2026-01-01",
      createdAt: "2026-01-01T00:00:00Z",
      deletedAt: null,
      deletedBy: null,
    },
    current: version,
    versions: [version],
    participants: [
      { participantIndex: 0, kind: "user", shareCents: 1000, paidCents: 0, user: me, guest: null },
    ],
    group: { id: groupId, name: "G", kind: "group" },
  };
}

function openRoom(): OpenAssignmentRoom {
  return {
    id: "room-1",
    groupId: "g1",
    status: "open",
    revision: 1,
    locked: false,
    title: "Almoço",
    occurredOn: "2026-09-19",
    totalCents: 100,
    host: { id: "user-2", handle: "bob", name: "Bob", avatarUrl: null, isBot: false },
    createdAt: "2026-09-19T12:00:00Z",
    itemCount: 2,
    ownedItemCount: 0,
    claimers: [],
    expenseId: null,
    joined: false,
  };
}

function settlementDetail(
  id: string,
  groupId: string,
  overrides: Partial<Settlement> = {},
): Settlement {
  return {
    id,
    operationId: `op-${id}`,
    groupId,
    fromKind: "user",
    fromId: "user-1",
    toUserId: "user-2",
    amountCents: 5000,
    status: "confirmed",
    createdBy: "user-1",
    createdAt: "2026-09-06T12:00:00.000Z",
    confirmedAt: "2026-09-06T12:00:00.000Z",
    voidedAt: null,
    voidedBy: null,
    ...overrides,
  };
}

beforeEach(() => {
  useAppStore.getState().reset();
});

describe("bootstrap failure", () => {
  it("keeps projections when a read fails", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []) },
      groupOrder: ["g1"],
      lastBootstrappedAccountId: me.id,
      bootstrapStatus: "ready",
    });

    useAppStore.getState().setBootstrapError("network");

    const state = useAppStore.getState();
    expect(state.bootstrapStatus).toBe("error");
    expect(state.bootstrapErrorCode).toBe("network");
    expect(Object.keys(state.groups)).toEqual(["g1"]);
    expect(state.lastBootstrappedAccountId).toBe(me.id);
  });
});

describe("applyExpensePage", () => {
  it("appends deduped ids, moves the cursor to the page tail and honors complete", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []) },
      expenseLists: { g1: { ids: ["e1"], cursor: { createdAt: "2026-01-01T00:00:00Z", id: "e1" }, complete: false, total: null } },
    });

    useAppStore.getState().applyExpensePage("g1", {
      expenses: [
        summary("e2", "g1", "2026-01-01T00:00:01Z"),
        summary("e3", "g1", "2026-01-01T00:00:02Z"),
      ],
      nextCursor: { createdAt: "2026-01-01T00:00:02Z", id: "e3" },
      complete: false,
      total: 9,
    });
    let list = useAppStore.getState().expenseLists.g1;
    expect(list?.ids).toEqual(["e1", "e2", "e3"]);
    // Cursor, completeness and total all come from the server envelope.
    expect(list?.cursor).toEqual({ createdAt: "2026-01-01T00:00:02Z", id: "e3" });
    expect(list?.complete).toBe(false);
    expect(list?.total).toBe(9);

    useAppStore.getState().applyExpensePage("g1", {
      expenses: [summary("e3", "g1", "2026-01-01T00:00:02Z")],
      nextCursor: null,
      complete: true,
      total: 3,
    });
    list = useAppStore.getState().expenseLists.g1;
    expect(list?.ids).toEqual(["e1", "e2", "e3"]);
    expect(list?.complete).toBe(true);
  });

  it("keeps the cursor unchanged when the page is empty", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []) },
      expenseLists: { g1: { ids: ["e1"], cursor: { createdAt: "2026-01-01T00:00:00Z", id: "e1" }, complete: false, total: null } },
    });

    useAppStore.getState().applyExpensePage("g1", {
      expenses: [],
      nextCursor: null,
      complete: true,
      total: 1,
    });

    const list = useAppStore.getState().expenseLists.g1;
    expect(list?.cursor).toBeNull();
    expect(list?.complete).toBe(true);
  });
});

describe("applyExpenseContext", () => {
  it("installs room metadata with detail and removes both with the group cache", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []) },
      groupOrder: ["g1"],
    });
    useAppStore.getState().applyExpenseContext({
      detail: detail("e1"),
      assignmentRoom: { id: "room-1", hostUserId: me.id },
    });

    expect(useAppStore.getState().expenseDetails.e1).toBeDefined();
    expect(useAppStore.getState().assignmentRoomsByExpenseId.e1).toEqual({
      id: "room-1",
      hostUserId: me.id,
    });

    useAppStore.getState().removeGroup("g1");
    expect(useAppStore.getState().expenseDetails.e1).toBeUndefined();
    expect(useAppStore.getState().assignmentRoomsByExpenseId.e1).toBeUndefined();
  });

  it("clears stale room metadata when context says the expense is ordinary", () => {
    useAppStore.setState({
      assignmentRoomsByExpenseId: {
        e1: { id: "room-1", hostUserId: me.id },
      },
    });
    useAppStore.getState().applyExpenseContext({
      detail: detail("e1"),
      assignmentRoom: null,
    });

    expect(useAppStore.getState().assignmentRoomsByExpenseId.e1).toBeUndefined();
  });

  it("keeps a newer detail, room, and list row when an older detail read lands late", () => {
    const newer = detail("e1");
    useAppStore.getState().applyExpenseContext({
      detail: { ...newer, expense: { ...newer.expense, currentVersionNo: 3, lastRecordedVersionNo: 3 } },
      assignmentRoom: null,
    });

    useAppStore.getState().applyExpenseContext({
      detail: detail("e1"),
      assignmentRoom: { id: "room-old", hostUserId: me.id },
    });

    expect(useAppStore.getState().expenses.e1?.versionNo).toBe(3);
    expect(useAppStore.getState().expenseDetails.e1?.expense.currentVersionNo).toBe(3);
    expect(useAppStore.getState().assignmentRoomsByExpenseId.e1).toBeUndefined();
  });

  it("drops a detail whose recorded head the projection has passed", () => {
    useAppStore.setState({
      expenseHealth: {
        e1: { invalidLatest: false, unsupported: false, contentInconsistent: false, chainValid: null, lastRecordedVersionNo: 2 },
      },
    });

    useAppStore.getState().applyExpenseContext({ detail: detail("e1"), assignmentRoom: null });

    expect(useAppStore.getState().expenseDetails.e1).toBeUndefined();
  });
});

describe("summaryFromDetail", () => {
  it("zeroes my share on a deleted bill to match the active-only server summary", () => {
    const base = detail("e1");
    const deleted: ExpenseDetail = {
      ...base,
      expense: {
        ...base.expense,
        status: "deleted",
        deletedAt: "2026-01-02T00:00:00Z",
        deletedBy: me.id,
      },
      participants: [
        { participantIndex: 0, kind: "user", shareCents: 1000, paidCents: 1000, user: me, guest: null },
      ],
    };

    expect(summaryFromDetail(base, me.id).myShareCents).toBe(1000);
    const deletedSummary = summaryFromDetail(deleted, me.id);
    expect(deletedSummary.myShareCents).toBe(0);
    expect(deletedSummary.myPaidCents).toBe(0);
  });
});

describe("openAssignmentRoomsByGroupId", () => {
  it("drops persisted entries that are not room arrays and junk rows inside them", () => {
    const migrated = migrateAppState({
      openAssignmentRoomsByGroupId: {
        g1: [openRoom(), null, "corrupted", { title: "no id" }],
        g2: "corrupted",
        g3: { rooms: [openRoom()] },
        g4: null,
      },
    }, 9);

    expect(migrated.openAssignmentRoomsByGroupId).toEqual({ g1: [openRoom()] });
  });

  it("migrates a v9 cache that never stored open rooms without touching it", () => {
    const migrated = migrateAppState({
      groups: { g1: snapshot("g1", []) },
      groupOrder: ["g1"],
      vendorCharges: [],
    }, 9);

    expect(migrated.groups.g1?.group.id).toBe("g1");
    expect(migrated.groupOrder).toEqual(["g1"]);
    expect(migrated.vendorCharges).toEqual([]);
    expect(migrated.openAssignmentRoomsByGroupId).toEqual({});
  });

  it("clears a group's open rooms together with the group cache", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []), g2: snapshot("g2", []) },
    });
    useAppStore.getState().applyOpenAssignmentRooms("g1", [openRoom()]);
    useAppStore.getState().applyOpenAssignmentRooms("g2", []);

    useAppStore.getState().removeGroup("g1");

    expect(useAppStore.getState().openAssignmentRoomsByGroupId).toEqual({
      g2: [],
    });
  });

  it("keeps a group's open rooms out of an absent group", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []) },
    });

    useAppStore.getState().applyOpenAssignmentRooms("g-missing", [openRoom()]);
    expect(useAppStore.getState().openAssignmentRoomsByGroupId).toEqual({});

    useAppStore.getState().removeGroup("g1");
    expect(useAppStore.getState().openAssignmentRoomsByGroupId).toEqual({});
  });

  it("marks one room joined without touching the others", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []) },
    });
    useAppStore.getState().applyOpenAssignmentRooms("g1", [
      openRoom(),
      { ...openRoom(), id: "room-2", joined: true },
    ]);

    useAppStore.getState().markOpenAssignmentRoomJoined("g1", "room-1");

    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([
      { ...openRoom(), joined: true },
      { ...openRoom(), id: "room-2", joined: true },
    ]);

    useAppStore.getState().markOpenAssignmentRoomJoined("g-missing", "room-1");
    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toHaveLength(2);
  });
});

describe("applyAllOpenAssignmentRooms", () => {
  function acceptedMember(groupId: string) {
    return {
      groupId,
      userId: me.id,
      status: "accepted" as const,
      invitedBy: null,
      acceptedAt: "2026-01-01T00:00:00Z",
      user: me,
    };
  }

  it("empties a group's stale list when the response has nothing for it", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", [], { members: [acceptedMember("g1")] }),
        g2: snapshot("g2", [], { members: [acceptedMember("g2")] }),
      },
    });
    useAppStore.getState().applyOpenAssignmentRooms("g1", [openRoom()]);

    useAppStore.getState().applyAllOpenAssignmentRooms([
      { ...openRoom(), id: "room-2", groupId: "g2" },
    ]);

    expect(useAppStore.getState().openAssignmentRoomsByGroupId).toEqual({
      g1: [],
      g2: [{ ...openRoom(), id: "room-2", groupId: "g2" }],
    });
  });

  it("keeps a higher-revision cached summary over the response body", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", [], { members: [acceptedMember("g1")] }) },
    });
    useAppStore.getState().applyAssignmentRoomSummaries([
      { ...openRoom(), revision: 5, ownedItemCount: 2 },
    ]);

    useAppStore.getState().applyAllOpenAssignmentRooms([openRoom()]);

    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([
      { ...openRoom(), revision: 5, ownedItemCount: 2 },
    ]);
    expect(useAppStore.getState().assignmentRoomSummaries["room-1"]?.revision).toBe(5);
  });

  it("stores response groups before their groups arrive and clears omitted accepted groups", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", [], { members: [acceptedMember("g1")] }) },
    });

    useAppStore.getState().applyAllOpenAssignmentRooms([
      { ...openRoom(), groupId: "g-future" },
    ]);

    expect(useAppStore.getState().openAssignmentRoomsByGroupId).toEqual({
      "g-future": [{ ...openRoom(), groupId: "g-future" }],
      g1: [],
    });
  });

  it("skips groups the caller's allowlist excludes", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", [], { members: [acceptedMember("g1")] }),
        g2: snapshot("g2", [], { members: [acceptedMember("g2")] }),
      },
    });
    useAppStore.getState().applyOpenAssignmentRooms("g1", [openRoom()]);

    useAppStore.getState().applyAllOpenAssignmentRooms(
      [{ ...openRoom(), id: "room-2", groupId: "g2" }],
      (groupId) => groupId !== "g1",
    );

    expect(useAppStore.getState().openAssignmentRoomsByGroupId).toEqual({
      g1: [openRoom()],
      g2: [{ ...openRoom(), id: "room-2", groupId: "g2" }],
    });
  });
});

describe("hostedAssignmentRooms", () => {
  function summary(overrides: Partial<OpenedAssignmentRoomSummary> = {}): OpenedAssignmentRoomSummary {
    return {
      id: "room-1",
      groupId: "g1",
      status: "open",
      revision: 1,
      locked: false,
      title: "Almoço",
      occurredOn: "2026-09-19",
      totalCents: 100,
      host: { id: "user-1", handle: "ana", name: "Ana", avatarUrl: null, isBot: false },
      createdAt: "2026-09-19T12:00:00Z",
      itemCount: 2,
      ownedItemCount: 0,
      claimers: [],
      expenseId: null,
      ...overrides,
    };
  }

  function hostedRoom(overrides: Partial<OpenedAssignmentRoomSummary> = {}): OpenedAssignmentRoomSummary {
    return { ...summary(), ...overrides };
  }

  it("follows live summaries: progress and review stay, finalized and stale ones don't", () => {
    useAppStore.getState().applyHostedAssignmentRooms([
      hostedRoom(),
      hostedRoom({ id: "room-2", groupId: null }),
    ]);

    useAppStore.getState().applyAssignmentRoomSummaries([
      summary({ revision: 3, status: "closed", ownedItemCount: 2 }),
    ]);
    expect(useAppStore.getState().hostedAssignmentRooms[0]).toMatchObject({
      status: "closed",
      ownedItemCount: 2,
    });

    useAppStore.getState().applyAssignmentRoomSummaries([summary({ revision: 2 })]);
    expect(useAppStore.getState().hostedAssignmentRooms[0]?.status).toBe("closed");

    useAppStore.getState().applyAssignmentRoomSummaries([
      summary({ revision: 4, status: "finalized" }),
    ]);
    expect(useAppStore.getState().hostedAssignmentRooms.map((room) => room.id)).toEqual(["room-2"]);
  });

  it("keeps the home card in step with a fresher group open-rooms list", () => {
    useAppStore.setState({ me, groups: { g1: snapshot("g1", []) } });
    useAppStore.getState().applyHostedAssignmentRooms([hostedRoom({ revision: 5 })]);

    useAppStore
      .getState()
      .applyOpenAssignmentRooms("g1", [{ ...summary({ revision: 8, ownedItemCount: 2 }), joined: true }]);
    useAppStore.getState().applyAssignmentRoomSummaries([summary({ revision: 8, ownedItemCount: 2 })]);

    expect(useAppStore.getState().hostedAssignmentRooms).toEqual([
      hostedRoom({ revision: 8, ownedItemCount: 2 }),
    ]);
  });

  it("prefers a newer live summary over an older list response", () => {
    useAppStore.getState().applyAssignmentRoomSummaries([
      summary({ revision: 5, status: "cancelled" }),
    ]);

    useAppStore.getState().applyHostedAssignmentRooms([hostedRoom({ revision: 2 })]);

    expect(useAppStore.getState().hostedAssignmentRooms).toEqual([]);
  });

  it("keeps persisted rooms, drops junk, and starts empty for a v7 cache", () => {
    expect(
      migrateAppState({ hostedAssignmentRooms: [hostedRoom(), null, "x", { title: "no id" }] }, 9)
        .hostedAssignmentRooms,
    ).toEqual([hostedRoom()]);
    expect(migrateAppState({ groupOrder: [] }, 9).hostedAssignmentRooms).toEqual([]);
  });
});

describe("replaceExpenseId", () => {
  it("renames in expenses, expense list ids and expense details", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []) },
      expenses: { old: summary("old", "g1", "2026-01-01T00:00:00Z") },
      expenseLists: { g1: { ids: ["old", "e9"], cursor: null, complete: true, total: null } },
      expenseDetails: { old: detail("old") },
    });

    useAppStore.getState().replaceExpenseId("old", "new");

    const state = useAppStore.getState();
    expect(state.expenses.old).toBeUndefined();
    expect(state.expenses.new?.id).toBe("new");
    expect(state.expenseLists.g1?.ids).toEqual(["new", "e9"]);
    expect(state.expenseDetails.old).toBeUndefined();
    expect(state.expenseDetails.new?.expense.id).toBe("new");
    expect(state.expenseDetails.new?.current.expenseId).toBe("new");
    expect(state.expenseDetails.new?.versions[0]?.expenseId).toBe("new");
  });
});

describe("applyConversation", () => {
  it("replaces the optimistic message with its acknowledgement exactly once", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []) },
      conversations: {},
    });

    useAppStore.getState().applyConversation("g1", {
      kind: "broadcast",
      messages: [message("client-1", "client-1", "2026-01-02T10:00:00Z")],
      events: [],
    });
    let conversation = useAppStore.getState().conversations.g1;
    expect(conversation?.messages).toHaveLength(1);
    expect(conversation?.messages[0]?.id).toBe("client-1");

    useAppStore.getState().applyConversation("g1", {
      kind: "broadcast",
      messages: [message("srv-1", "client-1", "2026-01-02T10:00:00Z")],
      events: [],
    });
    conversation = useAppStore.getState().conversations.g1;
    expect(conversation?.messages).toHaveLength(1);
    expect(conversation?.messages[0]?.id).toBe("srv-1");

    // The acknowledgement arriving twice, or an out-of-order provisional row,
    // must not resurrect the optimistic id or duplicate the row.
    useAppStore.getState().applyConversation("g1", {
      kind: "broadcast",
      messages: [message("client-1", "client-1", "2026-01-02T10:00:00Z")],
      events: [],
    });
    conversation = useAppStore.getState().conversations.g1;
    expect(conversation?.messages).toHaveLength(1);
    expect(conversation?.messages[0]?.id).toBe("srv-1");
  });

  it("hides a blocked sender's cached and later messages", () => {
    const other = { id: "u-other", handle: "other", name: "Other", avatarUrl: null, isBot: false };
    const fromOther = (id: string, createdAt: string): ChatMessage => ({
      ...message(id, id, createdAt),
      senderId: other.id,
      sender: other,
    });
    useAppStore.setState({ me, groups: { g1: snapshot("g1", []) }, conversations: {} });
    useAppStore.getState().applyConversation("g1", {
      kind: "broadcast",
      messages: [message("m1", "m1", "2026-01-02T10:00:00Z"), fromOther("m2", "2026-01-02T10:01:00Z")],
      events: [],
    });

    useAppStore.getState().applyUserBlocks([other]);
    expect(useAppStore.getState().conversations.g1?.messages.map((m) => m.id)).toEqual(["m1"]);

    useAppStore.getState().applyConversation("g1", {
      kind: "broadcast",
      messages: [fromOther("m3", "2026-01-02T10:02:00Z")],
      events: [],
    });
    expect(useAppStore.getState().conversations.g1?.messages.map((m) => m.id)).toEqual(["m1"]);

    useAppStore.getState().applyUserBlocks([]);
    const cleared = useAppStore.getState().conversations.g1;
    expect(cleared?.messages).toEqual([]);
    expect(cleared?.messagesComplete).toBe(false);
    expect(cleared?.messageCursor).toBeNull();
  });

  it("keeps cursors untouched for a live row but adopts them from a page", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []) },
      conversations: {
        g1: conversationState({
          messages: [message("m1", "m1", "2026-01-02T10:00:00Z")],
          messageCursor: { createdAt: "2026-01-02T10:00:00.000000Z", id: "m1" },
        }),
      },
    });

    useAppStore.getState().applyConversation("g1", {
      kind: "broadcast",
      messages: [message("m2", "m2", "2026-01-02T10:00:05Z")],
      events: [],
    });
    expect(useAppStore.getState().conversations.g1?.messageCursor?.id).toBe("m1");
    expect(useAppStore.getState().conversations.g1?.messagesComplete).toBe(false);

    useAppStore.getState().applyConversation("g1", {
      kind: "older",
      envelope: {
        messages: [],
        messageCursor: null,
        messagesComplete: true,
        events: [],
        eventCursor: null,
        eventsComplete: true,
        readWatermark: null,
      },
    });
    expect(useAppStore.getState().conversations.g1?.messageCursor).toBeNull();
    expect(useAppStore.getState().conversations.g1?.messagesComplete).toBe(true);
  });

  it("replaces an existing message with its erasure and rejects a stale cleartext resurrection", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []) },
      conversations: {},
    });

    const original = message("srv-1", "client-1", "2026-01-02T10:00:00Z");
    useAppStore.getState().applyConversation("g1", {
      kind: "broadcast",
      messages: [original],
      events: [],
    });
    useAppStore.getState().applyConversation("g1", {
      kind: "broadcast",
      messages: [{ ...original, content: null, erased: true }],
      events: [],
    });
    let conversation = useAppStore.getState().conversations.g1;
    expect(conversation?.messages).toHaveLength(1);
    expect(conversation?.messages[0]?.erased).toBe(true);
    expect(conversation?.messages[0]?.content).toBeNull();

    useAppStore.getState().applyConversation("g1", {
      kind: "head",
      envelope: {
        messages: [original],
        messageCursor: null,
        messagesComplete: true,
        events: [],
        eventCursor: null,
        eventsComplete: true,
        readWatermark: null,
      },
    });
    conversation = useAppStore.getState().conversations.g1;
    expect(conversation?.messages).toHaveLength(1);
    expect(conversation?.messages[0]?.erased).toBe(true);
    expect(conversation?.messages[0]?.content).toBeNull();
  });

  it("opens a locked row by the same id but never lets a placeholder replace opened or erased text", () => {
    const peer = { id: "user-2", handle: "bob", name: "Bob", avatarUrl: null, isBot: false };
    const at = "2026-01-02T10:00:00Z";
    const opened = { ...message("srv-1", "client-1", at), senderId: peer.id, sender: peer };
    const locked: ChatMessage = { ...opened, content: null, status: "locked" };
    const head = (messages: ChatMessage[]) => ({
      kind: "head" as const,
      envelope: {
        messages, messageCursor: null, messagesComplete: true,
        events: [], eventCursor: null, eventsComplete: true, readWatermark: null,
      },
    });
    useAppStore.setState({ me, groups: { g1: snapshot("g1", []) }, conversations: {} });

    useAppStore.getState().applyConversation("g1", head([locked]));
    let conversation = useAppStore.getState().conversations.g1;
    expect(conversation?.messages).toEqual([locked]);
    expect(conversation?.reconcile.readableThroughMessageId).toBe("srv-1");

    useAppStore.getState().applyConversation("g1", head([opened]));
    useAppStore.getState().applyConversation("g1", { kind: "broadcast", messages: [locked], events: [] });
    expect(useAppStore.getState().conversations.g1?.messages).toEqual([opened]);

    const erased: ChatMessage = { ...opened, content: null, erased: true };
    useAppStore.getState().applyConversation("g1", { kind: "broadcast", messages: [erased], events: [] });
    useAppStore.getState().applyConversation("g1", head([locked]));
    useAppStore.getState().applyConversation("g1", head([opened]));
    conversation = useAppStore.getState().conversations.g1;
    expect(conversation?.messages).toEqual([erased]);
  });

  it("keeps my provisional text when the acknowledged row is still locked here", () => {
    const at = "2026-01-02T10:00:00Z";
    const provisional = message("client-1", "client-1", at);
    const locked: ChatMessage = { ...message("srv-1", "client-1", at), content: null, status: "locked" };
    useAppStore.setState({ me, groups: { g1: snapshot("g1", []) }, conversations: {} });

    useAppStore.getState().applyConversation("g1", { kind: "broadcast", messages: [provisional], events: [] });
    useAppStore.getState().applyConversation("g1", { kind: "broadcast", messages: [locked], events: [] });

    expect(useAppStore.getState().conversations.g1?.messages).toEqual([{ ...provisional, id: "srv-1" }]);
  });

  it("dedupes events by id", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", []) },
      conversations: {
        g1: conversationState({ messages: [message("m1", "m1", "2026-01-02T10:00:00Z")] }),
      },
    });

    useAppStore.getState().applyConversation("g1", {
      kind: "broadcast",
      messages: [],
      events: [event(1, "2026-01-02T10:00:01Z"), event(1, "2026-01-02T10:00:01Z")],
    });

    expect(useAppStore.getState().conversations.g1?.events).toHaveLength(1);
  });
});

describe("ledger metadata and projections", () => {
  function metadata(groupId: string, overrides: Partial<OpenedGroupMetadata> = {}): OpenedGroupMetadata {
    const base = snapshot(groupId, []);
    return {
      group: base.group,
      dmCounterparty: null,
      dmState: "normal",
      members: [],
      lastEventId: 7,
      unreadCount: 2,
      lastMessage: null,
      lastActivityAt: base.lastActivityAt,
      archivedAt: null,
      financialHistorySharedAt: null,
      formerMembers: [],
      overview: { avatar: { kind: "initials" } },
      ...overrides,
    };
  }

  function health(lastRecordedVersionNo: number, chainValid: boolean | null = null): ExpenseReadHealth {
    return { invalidLatest: false, unsupported: false, contentInconsistent: false, chainValid, lastRecordedVersionNo };
  }

  const owed = [{ kind: "user" as const, participantId: me.id, netCents: 500 }];

  describe("expense health", () => {
    it("keeps a newer recorded head when an older health read lands late", () => {
      useAppStore.setState({ expenseHealth: { e1: health(2, true) } });

      useAppStore.getState().applyExpenseHealth({ e1: health(1, true) });

      expect(useAppStore.getState().expenseHealth.e1).toEqual(health(2, true));
    });

    it("keeps the verdict for an unchanged recorded head when a read without one lands", () => {
      useAppStore.setState({ expenseHealth: { e1: health(2, true) } });

      useAppStore.getState().applyExpenseHealth({ e1: health(2, null) });

      expect(useAppStore.getState().expenseHealth.e1).toEqual(health(2, true));
    });

    it("takes a newer recorded head as it lands", () => {
      useAppStore.setState({ expenseHealth: { e1: health(2, true) } });

      useAppStore.getState().applyExpenseHealth({ e1: health(3, null) });

      expect(useAppStore.getState().expenseHealth.e1).toEqual(health(3, null));
    });
  });

  describe("applyLedgerBootstrap", () => {
    const serverTime = "2026-01-06T00:00:00Z";

    it("keeps a projection that arrived while an older bootstrap was in flight", () => {
      const store = useAppStore.getState();
      const incoming = metadata("g1");
      store.applyLedgerMetadata([incoming]);
      const known = useAppStore.getState().groupOrder;
      const projected = snapshot("g1", recentExpenses(1, "g1"), {
        group: { ...incoming.group, ledgerVersion: 2 }, balances: owed, expenseCount: 1,
      });
      store.applyLedgerProjection({ snapshot: projected, status: { kind: "ready", lastSeq: 9 }, health: {} });
      const list = useAppStore.getState().expenseLists.g1;

      store.applyLedgerBootstrap({ me, serverTime, groups: [incoming] }, known);

      const state = useAppStore.getState();
      expect(state.groups.g1).toBe(projected);
      expect(state.expenseLists.g1).toBe(list);
      expect(state.ledgerRead.g1).toEqual({ kind: "ready", lastSeq: 9 });
    });

    it("keeps a group created after the request and does not resurrect one removed since", () => {
      const store = useAppStore.getState();
      const removed = metadata("removed");
      store.applyLedgerMetadata([removed]);
      const known = useAppStore.getState().groupOrder;
      store.removeGroup("removed");
      const created = snapshot("created", recentExpenses(1, "created"));
      store.applyLedgerProjection({ snapshot: created, status: { kind: "ready", lastSeq: 3 }, health: {} });

      store.applyLedgerBootstrap({ me, serverTime, groups: [removed] }, known);

      const state = useAppStore.getState();
      expect(state.groupOrder).toEqual(["created"]);
      expect(state.groups.created).toBe(created);
      expect(state.groups.removed).toBeUndefined();
      expect(state.expenseLists.created?.ids).toEqual(["e1"]);
      expect(state.ledgerRead.created).toEqual({ kind: "ready", lastSeq: 3 });
    });

    it("drops absent groups and their slices, keeping money when updating retained metadata", () => {
      const g1 = snapshot("g1", recentExpenses(1, "g1"), { balances: owed, expenseCount: 1 });
      const g2 = snapshot("g2", []);
      const conversation = conversationState({ messages: [message("m1", "m1", serverTime)] });
      const store = useAppStore.getState();
      for (const group of [g1, g2]) {
        store.applyLedgerProjection({ snapshot: group, status: { kind: "ready", lastSeq: 5 }, health: {} });
      }
      const keptList = useAppStore.getState().expenseLists.g1;
      const room = openRoom();
      const payment = (id: string, groupId: string): Settlement => ({
        id, operationId: id, groupId, fromKind: "user", fromId: me.id, toUserId: "user-2", amountCents: 100, status: "confirmed",
        createdBy: me.id, createdAt: serverTime, confirmedAt: serverTime, voidedAt: null, voidedBy: null,
      });
      useAppStore.setState({
        conversations: { g1: conversation, g2: conversationState() },
        openAssignmentRoomsByGroupId: { g1: [room], g2: [{ ...room, id: "room-2", groupId: "g2" }] },
        expenseDetails: { kept: detail("kept", "g1"), dropped: detail("dropped", "g2"), linked: detail("linked", "other") },
        assignmentRoomsByExpenseId: { dropped: { id: "room-2", hostUserId: me.id }, linked: { id: "room-3", hostUserId: me.id } },
        settlementDetails: { kept: payment("kept", "g1"), dropped: payment("dropped", "g2"), linked: payment("linked", "other") },
      });
      const group = { ...g1.group, ledgerVersion: 2, name: "Renomeado" };

      store.applyLedgerBootstrap({
        me, serverTime, groups: [metadata("g1", { group, archivedAt: serverTime, formerMembers: [me] })],
      }, ["g1", "g2"]);

      const state = useAppStore.getState();
      expect(state.groupOrder).toEqual(["g1"]);
      expect(state.groups).toEqual({ g1: expect.objectContaining({
        group, balances: owed, recentExpenses: g1.recentExpenses, expenseCount: 1, archivedAt: null, formerMembers: [me],
      }) });
      expect(state.expenseLists).toEqual({ g1: keptList });
      expect(state.conversations).toEqual({ g1: conversation });
      expect(state.openAssignmentRoomsByGroupId).toEqual({ g1: [room] });
      expect(state.ledgerRead).toEqual({ g1: { kind: "ready", lastSeq: 5 } });
      expect(Object.keys(state.expenseDetails).sort()).toEqual(["kept", "linked"]);
      expect(state.assignmentRoomsByExpenseId).toEqual({ linked: { id: "room-3", hostUserId: me.id } });
      expect(Object.keys(state.settlementDetails).sort()).toEqual(["kept", "linked"]);
    });

    it("publishes a new metadata-only group and records the successful account bootstrap", () => {
      const store = useAppStore.getState();
      store.setBootstrapError("network");

      store.applyLedgerBootstrap({ me, serverTime, groups: [metadata("g1")] });

      const state = useAppStore.getState();
      expect(state.me).toEqual(me);
      expect(state.groupOrder).toEqual(["g1"]);
      expect(state.groups.g1).toMatchObject({
        balances: [], guests: [], settlements: [], recentExpenses: [], expenseCount: 0, pairwiseEdges: [],
        overview: { avatar: { kind: "initials" }, spending: null },
      });
      expect(state.conversations.g1).toEqual(conversationState());
      expect(state.ledgerRead.g1).toBeUndefined();
      expect(state.expenseLists.g1).toBeUndefined();
      expect(state.lastBootstrapAt).not.toBeNull();
      expect(state.bootstrapStatus).toBe("ready");
      expect(state.bootstrapErrorCode).toBeNull();
      expect(state.lastBootstrappedAccountId).toBe(me.id);
    });

    it("retains every slice of a group whose incoming metadata is older", () => {
      const localExpense = summary("e-local", "g1", "2026-01-05T00:00:00Z");
      useAppStore.setState({
        me,
        groups: { g1: snapshot("g1", [localExpense], { group: { ...snapshot("g1", []).group, ledgerVersion: 9 } }) },
        groupOrder: ["g1"],
        expenseLists: { g1: { ids: ["e-local"], cursor: null, complete: true, total: null } },
        conversations: { g1: conversationState({ messages: [message("m1", "m1", "2026-01-02T00:00:00Z")] }) },
        expenses: { "e-local": localExpense },
      });

      useAppStore.getState().applyLedgerBootstrap(
        { me, serverTime, groups: [metadata("g1", { group: { ...snapshot("g1", []).group, ledgerVersion: 4 } })] },
        ["g1"],
      );

      const state = useAppStore.getState();
      expect(state.groups.g1?.group.ledgerVersion).toBe(9);
      expect(state.expenseLists.g1?.ids).toEqual(["e-local"]);
      expect(state.conversations.g1?.messages).toHaveLength(1);
      expect(state.expenses).toEqual({ "e-local": localExpense });
    });

    it("keeps encrypted read statuses through a metadata bootstrap without inventing readiness", () => {
      useAppStore.setState({
        groups: { g3: snapshot("g3", [], { group: { ...snapshot("g3", []).group, ledgerVersion: 9 } }) },
        ledgerRead: { g2: { kind: "error", code: "network" }, g3: { kind: "locked", blockedAtSeq: 4 } },
      });

      useAppStore.getState().applyLedgerBootstrap({
        me,
        serverTime,
        groups: [metadata("g1"), metadata("g2"), metadata("g3")],
      });

      expect(useAppStore.getState().ledgerRead).toEqual({
        g2: { kind: "error", code: "network" },
        g3: { kind: "locked", blockedAtSeq: 4 },
      });
    });
  });

  it("publishes structure for a new group without money and never overwrites projected money", () => {
    useAppStore.setState({ me });
    useAppStore.getState().applyLedgerMetadata([metadata("g1")]);
    expect(useAppStore.getState().groups.g1).toMatchObject({
      unreadCount: 2, balances: [], recentExpenses: [], expenseCount: 0,
      overview: { avatar: { kind: "initials" }, spending: null },
    });

    const projected = snapshot("g1", recentExpenses(2, "g1"), { balances: owed, expenseCount: 2 });
    useAppStore.getState().applyLedgerProjection({ snapshot: projected, status: { kind: "ready", lastSeq: 9 }, health: {} });
    const renamed = { ...projected.group, ledgerVersion: 2, name: "Renomeado" };
    useAppStore.getState().applyLedgerMetadata([
      metadata("g1", { group: renamed, unreadCount: 5, archivedAt: "2026-01-03T00:00:00Z", formerMembers: [me] }),
    ]);
    expect(useAppStore.getState().groups.g1).toMatchObject({
      group: renamed, unreadCount: 5, balances: owed, recentExpenses: projected.recentExpenses, expenseCount: 2,
      archivedAt: null, formerMembers: [me],
    });

    useAppStore.getState().applyLedgerMetadata([metadata("g1", { unreadCount: 9 })]);
    expect(useAppStore.getState().groups.g1?.unreadCount).toBe(5);
  });

  it("keeps an opened or erased preview over a placeholder for the same message", () => {
    const at = "2026-01-02T10:00:00Z";
    const sent = { senderId: me.id, createdAt: at, sender: me };
    const locked = { ...sent, erased: false, content: null, status: "locked" } as const;
    const opened = { ...sent, erased: false, content: "Oi" } as const;
    const erased = { ...sent, erased: true, content: null } as const;
    const preview = () => useAppStore.getState().groups.g1?.lastMessage;
    useAppStore.setState({ me });

    useAppStore.getState().applyLedgerMetadata([metadata("g1", { lastMessage: locked })]);
    expect(preview()).toEqual(locked);
    useAppStore.getState().applyLedgerMetadata([metadata("g1", { lastMessage: opened })]);
    useAppStore.getState().applyLedgerMetadata([metadata("g1", { lastMessage: locked })]);
    expect(preview()).toEqual(opened);

    const committed = useAppStore.getState().applyLedgerProjection({
      snapshot: snapshot("g1", [], { lastMessage: locked }), status: { kind: "ready", lastSeq: 1 }, health: {},
    });
    expect(committed?.lastMessage).toEqual(opened);
    expect(useAppStore.getState().groups.g1).toBe(committed);

    useAppStore.getState().applyLedgerMetadata([metadata("g1", { lastMessage: erased })]);
    useAppStore.getState().applyLedgerBootstrap({ me, serverTime: at, groups: [metadata("g1", { lastMessage: opened })] });
    expect(preview()).toEqual(erased);

    const newer = { ...locked, createdAt: "2026-01-02T10:01:00Z" };
    useAppStore.getState().applyLedgerMetadata([metadata("g1", { lastMessage: newer, unreadCount: 3 })]);
    expect(useAppStore.getState().groups.g1).toMatchObject({ lastMessage: newer, unreadCount: 3 });
  });

  it("publishes ready projections in order and keeps the last ready money while locked or failing", () => {
    useAppStore.setState({ me });
    const ready = snapshot("g1", recentExpenses(1, "g1"), { balances: owed });
    useAppStore.getState().applyLedgerProjection({ snapshot: ready, status: { kind: "ready", lastSeq: 9 }, health: {} });
    expect(useAppStore.getState().expenseLists.g1?.ids).toEqual(["e1"]);
    expect(useAppStore.getState().expenses.e1).toEqual(ready.recentExpenses[0]);

    const older = snapshot("g1", [], { balances: [] });
    useAppStore.getState().applyLedgerProjection({ snapshot: older, status: { kind: "ready", lastSeq: 5 }, health: {} });
    useAppStore.getState().applyLedgerProjection({
      snapshot: older, status: { kind: "locked", blockedAtSeq: 12 }, health: {},
    });
    expect(useAppStore.getState().groups.g1).toBe(ready);
    expect(useAppStore.getState().ledgerRead.g1).toEqual({ kind: "locked", blockedAtSeq: 12 });

    useAppStore.getState().applyLedgerProjection({ snapshot: older, status: { kind: "error", code: "network" }, health: {} });
    expect(useAppStore.getState().groups.g1).toBe(ready);
    expect(useAppStore.getState().ledgerRead.g1).toEqual({ kind: "error", code: "network" });

    useAppStore.getState().applyLedgerProjection({ snapshot: older, status: { kind: "ready", lastSeq: 12 }, health: {} });
    expect(useAppStore.getState().groups.g1).toBe(older);
    expect(useAppStore.getState().ledgerRead.g1).toEqual({ kind: "ready", lastSeq: 12 });
  });

  it("keeps a history verdict until another version is recorded", () => {
    const project = (lastSeq: number, entry: ExpenseReadHealth) =>
      useAppStore.getState().applyLedgerProjection({
        snapshot: snapshot("g1", recentExpenses(1, "g1")), status: { kind: "ready", lastSeq }, health: { e1: entry },
      });
    project(1, health(1, false));
    project(2, health(1));
    expect(useAppStore.getState().expenseHealth.e1).toEqual(health(1, false));
    project(3, health(2));
    expect(useAppStore.getState().expenseHealth.e1).toEqual(health(2));
  });

  it("purges readiness and health with a removed group", () => {
    useAppStore.getState().applyLedgerProjection({
      snapshot: snapshot("g1", recentExpenses(1, "g1")), status: { kind: "ready", lastSeq: 3 }, health: { e1: health(1) },
    });
    useAppStore.getState().applyLedgerProjection({
      snapshot: snapshot("g2", [summary("e9", "g2", "2026-01-01T00:00:00Z")]), status: { kind: "ready", lastSeq: 4 },
      health: { e9: health(1) },
    });

    useAppStore.getState().removeGroup("g1");
    expect(useAppStore.getState().ledgerRead).toEqual({ g2: { kind: "ready", lastSeq: 4 } });
    expect(useAppStore.getState().expenseHealth).toEqual({ e9: health(1) });

    useAppStore.getState().reset();
    expect(useAppStore.getState().ledgerRead).toEqual({});
    expect(useAppStore.getState().expenseHealth).toEqual({});
  });

  describe("applyLedgerProjection", () => {
    it("seeds complete=false when the snapshot has 20 recent expenses", () => {
      useAppStore.getState().applyLedgerProjection({
        snapshot: snapshot("g1", recentExpenses(20, "g1")),
        status: { kind: "ready", lastSeq: 0 },
        health: {},
      });
      expect(useAppStore.getState().expenseLists.g1?.complete).toBe(false);
    });

    it("seeds complete=true when the snapshot has fewer than 20 recent expenses", () => {
      useAppStore.getState().applyLedgerProjection({
        snapshot: snapshot("g1", recentExpenses(3, "g1")),
        status: { kind: "ready", lastSeq: 0 },
        health: {},
      });
      expect(useAppStore.getState().expenseLists.g1?.complete).toBe(true);
    });

    it("merges a re-seeded list: new head first, previous tail preserved, ids deduped", () => {
      useAppStore.setState({
        me,
        groups: { g1: snapshot("g1", [summary("e2", "g1", "2026-01-01T00:00:02Z"), summary("e3", "g1", "2026-01-01T00:00:01Z")]) },
        expenseLists: { g1: { ids: ["e2", "e3", "e4"], cursor: { createdAt: "2026-01-01T00:00:00Z", id: "e4" }, complete: true, total: null } },
      });

      useAppStore.getState().applyLedgerProjection({
        snapshot: snapshot("g1", [summary("e1", "g1", "2026-01-01T00:00:03Z"), summary("e2", "g1", "2026-01-01T00:00:02Z")]),
        status: { kind: "ready", lastSeq: 0 },
        health: {},
      });

      expect(useAppStore.getState().expenseLists.g1?.ids).toEqual(["e1", "e2", "e3", "e4"]);
    });

    it("drops snapshots strictly older than the stored ledgerVersion", () => {
      const v6 = snapshot("g1", []);
      v6.group.ledgerVersion = 6;
      useAppStore.getState().applyLedgerProjection({ snapshot: v6, status: { kind: "ready", lastSeq: 0 }, health: {} });

      const v5 = snapshot("g1", recentExpenses(1, "g1"), { lastEventId: 99 });
      v5.group.ledgerVersion = 5;
      useAppStore.getState().applyLedgerProjection({ snapshot: v5, status: { kind: "ready", lastSeq: 0 }, health: {} });

      expect(useAppStore.getState().groups.g1).toBe(v6);
      expect(useAppStore.getState().groups.g1?.group.ledgerVersion).toBe(6);
    });

    it("applies snapshots at the same ledgerVersion", () => {
      const v6 = snapshot("g1", []);
      v6.group.ledgerVersion = 6;
      useAppStore.getState().applyLedgerProjection({ snapshot: v6, status: { kind: "ready", lastSeq: 0 }, health: {} });

      const v6b = snapshot("g1", recentExpenses(1, "g1"), { lastEventId: 42 });
      v6b.group.ledgerVersion = 6;
      useAppStore.getState().applyLedgerProjection({ snapshot: v6b, status: { kind: "ready", lastSeq: 0 }, health: {} });

      expect(useAppStore.getState().groups.g1).toBe(v6b);
      expect(useAppStore.getState().groups.g1?.recentExpenses).toHaveLength(1);
    });

    it("paints a cached fold as stale for a group no read has answered", () => {
      const cached = snapshot("g1", recentExpenses(1, "g1"));
      useAppStore.getState().applyLedgerProjection({
        snapshot: cached,
        status: { kind: "stale", lastSeq: 3 },
        health: {},
      });
      expect(useAppStore.getState().groups.g1).toBe(cached);
      expect(useAppStore.getState().ledgerRead.g1).toEqual({ kind: "stale", lastSeq: 3 });
    });

    it("keeps a ready fold over a cached paint that arrives after it", () => {
      const v6 = snapshot("g1", []);
      v6.group.ledgerVersion = 6;
      useAppStore.getState().applyLedgerProjection({ snapshot: v6, status: { kind: "ready", lastSeq: 9 }, health: {} });

      const v6b = snapshot("g1", recentExpenses(1, "g1"), { lastEventId: 42 });
      v6b.group.ledgerVersion = 6;
      useAppStore.getState().applyLedgerProjection({ snapshot: v6b, status: { kind: "stale", lastSeq: 3 }, health: {} });

      expect(useAppStore.getState().groups.g1).toBe(v6);
      expect(useAppStore.getState().ledgerRead.g1).toEqual({ kind: "ready", lastSeq: 9 });
    });
  });
});

describe("setGroupArchivedAt", () => {
  it("replaces the snapshot so selector caches bust", () => {
    const original = snapshot("g1", []);
    useAppStore.setState({ groups: { g1: original }, groupOrder: ["g1"] });

    useAppStore.getState().setGroupArchivedAt("g1", "2026-09-10T08:00:00.000Z");

    const state = useAppStore.getState();
    expect(state.groups.g1).not.toBe(original);
    expect(state.groups.g1?.archivedAt).toBe("2026-09-10T08:00:00.000Z");
    expect(state.groups.g1?.members).toBe(original.members);
    expect(state.groupOrder).toEqual(["g1"]);
  });

  it("clears the timestamp with null and ignores absent groups", () => {
    const original = snapshot("g1", [], { archivedAt: "2026-09-10T08:00:00.000Z" });
    useAppStore.setState({ groups: { g1: original }, groupOrder: ["g1"] });

    useAppStore.getState().setGroupArchivedAt("g1", null);
    expect(useAppStore.getState().groups.g1?.archivedAt).toBeNull();

    useAppStore.getState().setGroupArchivedAt("missing", "2026-09-10T08:00:00.000Z");
    expect(useAppStore.getState().groups.missing).toBeUndefined();
  });
});

describe("reset", () => {
  it("restores the initial state, keeps hydrated and clears persisted storage", () => {
    useAppStore.getState().applyLedgerBootstrap({
      me,
      serverTime: "2026-01-03T00:00:00Z",
      groups: [metadataOfSnapshot(snapshot("g1", []))],
    });
    useAppStore.getState().applyLedgerProjection({
      snapshot: snapshot("g1", recentExpenses(2, "g1")),
      status: { kind: "ready", lastSeq: 0 },
      health: {},
    });
    useAppStore.setState({ openAssignmentRoomsByGroupId: { g1: [openRoom()] } });
    useAppStore.getState().setOwnPix({ kind: "ready", type: "email", hint: "a**@test.com" });
    expect(useAppStore.getState().me).not.toBeNull();

    useAppStore.getState().reset();

    const state = useAppStore.getState();
    expect(state.me).toBeNull();
    expect(state.ownPix).toEqual({ kind: "loading" });
    expect(state.groups).toEqual({});
    expect(state.groupOrder).toEqual([]);
    expect(state.expenseLists).toEqual({});
    expect(state.expenses).toEqual({});
    expect(state.expenseDetails).toEqual({});
    expect(state.assignmentRoomsByExpenseId).toEqual({});
    expect(state.openAssignmentRoomsByGroupId).toEqual({});
    expect(state.conversations).toEqual({});
    expect(state.vendorCharges).toEqual([]);
    expect(state.activity).toEqual({
      items: [],
      oldestId: null,
      complete: false,
      read: { status: "idle" },
      readIds: [],
      dismissedIds: [],
    });
    expect(state.activityViewedAt).toEqual({});
    expect(state.lastBootstrapAt).toBeNull();
    expect(state.hydrated).toBe(true);
  });
});

describe("vendor charges", () => {
  const charge1: VendorCharge = {
    id: "vc-1",
    userId: "user-1",
    locked: false,
    amountCents: 1500,
    description: "Taxa de entrega",
    status: "pending",
    createdAt: "2026-01-01T10:00:00Z",
    confirmedAt: null,
  };

  const charge2: VendorCharge = {
    id: "vc-2",
    userId: "user-1",
    locked: false,
    amountCents: 3200,
    description: "Lanche",
    status: "received",
    createdAt: "2026-01-01T11:00:00Z",
    confirmedAt: "2026-01-01T11:05:00Z",
  };

  const chargePage = (charges: VendorCharge[], overrides = {}) => ({
    charges,
    nextCursor: null,
    complete: true,
    total: charges.length,
    receivedCount: charges.filter((c) => c.status === "received").length,
    ...overrides,
  });

  it("seeds charges from a head page and appends an older one", () => {
    useAppStore.getState().applyChargePage(chargePage([charge1]), true);
    expect(useAppStore.getState().vendorCharges).toEqual([charge1]);

    useAppStore.getState().applyChargePage(chargePage([charge2]), false);
    expect(useAppStore.getState().vendorCharges).toEqual([charge1, charge2]);

    // A head load replaces the list rather than appending to it again.
    useAppStore.getState().applyChargePage(chargePage([charge1]), true);
    expect(useAppStore.getState().vendorCharges).toEqual([charge1]);
  });

  it("takes totals from the page and today's sum from its own setter", () => {
    useAppStore
      .getState()
      .applyChargePage(chargePage([charge1], { total: 87, receivedCount: 40 }), true);
    useAppStore.getState().setReceivedTodayCents(5_000_000_000);

    const summary = useAppStore.getState().chargeSummary;
    expect(summary.total).toBe(87);
    expect(summary.receivedCount).toBe(40);
    // Beyond int4: a day's takings must survive intact.
    expect(summary.receivedTodayCents).toBe(5_000_000_000);
  });

  it("clears vendor history and today's sum back to unavailable", () => {
    useAppStore.getState().applyChargePage(chargePage([charge1]), true);
    useAppStore.getState().setReceivedTodayCents(5_000);
    useAppStore.getState().clearVendorHistory();

    expect(useAppStore.getState().vendorCharges).toEqual([]);
    expect(useAppStore.getState().chargeSummary).toEqual(useAppStore.getInitialState().chargeSummary);
  });

  it("upserts a new vendor charge at the beginning", () => {
    useAppStore.getState().applyChargePage(chargePage([charge1]), true);
    useAppStore.getState().upsertVendorCharge(charge2);
    expect(useAppStore.getState().vendorCharges).toEqual([charge2, charge1]);
  });

  it("updates an existing vendor charge in place", () => {
    useAppStore.getState().applyChargePage(chargePage([charge1, charge2]), true);
    const updatedCharge1: VendorCharge = {
      ...charge1,
      status: "received",
      confirmedAt: "2026-01-01T10:15:00Z",
    };
    useAppStore.getState().upsertVendorCharge(updatedCharge1);
    expect(useAppStore.getState().vendorCharges).toEqual([updatedCharge1, charge2]);
  });

  it("moves the total on record and the received count on confirm, without double counting", () => {
    useAppStore.getState().applyChargePage(chargePage([charge1], { total: 5, receivedCount: 2 }), true);

    const recorded: VendorCharge = { ...charge1, id: "vc-3", status: "pending", confirmedAt: null };
    useAppStore.getState().upsertVendorCharge(recorded);
    expect(useAppStore.getState().chargeSummary).toMatchObject({ total: 6, receivedCount: 2 });

    const confirmed: VendorCharge = { ...charge1, status: "received", confirmedAt: "2026-01-01T10:15:00Z" };
    useAppStore.getState().upsertVendorCharge(confirmed);
    expect(useAppStore.getState().chargeSummary).toMatchObject({ total: 6, receivedCount: 3 });

    useAppStore.getState().upsertVendorCharge(confirmed);
    expect(useAppStore.getState().chargeSummary).toMatchObject({ total: 6, receivedCount: 3 });
  });

  it("does not move the total for a charge first seen as received", () => {
    useAppStore.getState().applyChargePage(chargePage([charge1], { total: 5, receivedCount: 2 }), true);

    useAppStore.getState().upsertVendorCharge(charge2);
    expect(useAppStore.getState().chargeSummary).toMatchObject({ total: 5, receivedCount: 3 });
  });

  it("keeps counts the server has not reported unknown", () => {
    useAppStore.getState().upsertVendorCharge(charge1);
    expect(useAppStore.getState().chargeSummary).toMatchObject({ total: null, receivedCount: null });
  });
});

describe("app-store persistence", () => {
  const at = "2026-09-06T12:00:00.000Z";
  const peer = { id: "user-2", handle: "bob", name: "Bob", avatarUrl: null, isBot: false };
  const avatar = { kind: "emoji", emoji: "🍕" } as const;
  const expense = summary("e1", "g1", at);
  const chatMessage = message("m1", "m1", at);
  const ledgerEvent = { ...event(3, at), payload: { amountCents: 250 } };
  const list = { ids: [expense.id], cursor: { createdAt: at, id: expense.id }, complete: true, total: 1 };
  const receipts = { readIds: [3], dismissedIds: [4] };
  const groups = {
    g1: snapshot("g1", [expense], {
      members: [{ groupId: "g1", userId: me.id, status: "accepted", invitedBy: null, acceptedAt: at, user: me }],
      balances: [{ kind: "user", participantId: me.id, netCents: 500 }],
      guests: [{ id: "guest-1", displayName: "Cris", expenseId: expense.id }],
      settlements: [settlementDetail("settlement-1", "g1")],
      pairwiseEdges: [{ fromKind: "user", fromId: peer.id, toId: me.id, amountCents: 500 }],
      expenseCount: 1,
      overview: { avatar, spending: { totalCents: 1000, participants: [] } },
      lastEventId: 3,
      unreadCount: 1,
      lastMessage: { senderId: me.id, createdAt: at, sender: me, erased: false, content: chatMessage.content },
      lastActivityAt: at,
      archivedAt: at,
      financialHistorySharedAt: at,
      formerGuests: [],
      formerMembers: [peer],
    }),
  };
  const metadata = {
    me,
    groupOrder: ["g1"],
    activityViewedAt: { [me.id]: at },
    lastBootstrapAt: at,
    lastBootstrappedAccountId: me.id,
    blockedUsers: [peer],
  };
  const chat = conversationState({ messages: [chatMessage], messagesComplete: true, messageCursor: { createdAt: at, id: chatMessage.id } });
  const ledgerState = {
    ...metadata,
    groups,
    expenseLists: { g1: list },
    myExpenses: list,
    expenses: { e1: expense },
    expenseDetails: { e1: detail("e1") },
    activity: { ...receipts, items: [ledgerEvent], oldestId: ledgerEvent.id, complete: true, read: { status: "ready" } },
    conversations: {
      g1: { ...chat, events: [ledgerEvent], eventCursor: { createdAt: at, id: String(ledgerEvent.id) }, eventsComplete: true },
    },
  } satisfies Partial<AppState>;
  const storedGroup = {
    ...groups.g1,
    group: { ...groups.g1.group, name: "Grupo" },
    balances: [], guests: [], settlements: [], recentExpenses: [], pairwiseEdges: [], expenseCount: 0,
    overview: { avatar: { kind: "initials" }, spending: null },
    lastMessage: null,
  };
  const room = openRoom();
  const vendorRow = {
    id: "vc-1",
    userId: me.id,
    locked: false,
    amountCents: 1500,
    description: "Entrega",
    status: "pending",
    createdAt: at,
    confirmedAt: null,
  } satisfies VendorCharge;
  const nonLedgerState = {
    assignmentRoomsByExpenseId: { e1: { id: room.id, hostUserId: room.host.id } },
    openAssignmentRoomsByGroupId: { g1: [room] },
    hostedAssignmentRooms: [room],
  } satisfies Partial<AppState>;
  const namespace = getSupabaseStorageNamespace();
  const key = `dividimos-app:${namespace}`;

  beforeEach(() => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    vi.resetModules();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("drops v9 money, chat content and vendor projections and keeps group, room, and account metadata", async () => {
    const storage = createIdbStorage(`dividimos:${namespace}`, "app");
    await storage.setItem(
      key,
      JSON.stringify({
        version: 9,
        state: {
          ...ledgerState,
          ...nonLedgerState,
          vendorCharges: [vendorRow],
          chargeSummary: { cursor: null, complete: true, total: 1, receivedCount: 1, receivedTodayCents: 500 },
        },
      }),
    );
    const { useAppStore: store } = await import("./app-store");
    await store.persist.rehydrate();

    const hydrated = store.getState();
    expect(hydrated).toMatchObject({ ...metadata, ...nonLedgerState, hydrated: true });
    expect(hydrated.groups).toEqual({ g1: storedGroup });
    expect(hydrated.expenseLists).toEqual({});
    expect(hydrated.myExpenses).toEqual({ ids: [], cursor: null, complete: false, total: null });
    expect(hydrated.expenses).toEqual({});
    expect(hydrated.expenseDetails).toEqual({});
    expect(hydrated.activity).toEqual({ ...receipts, items: [], oldestId: null, complete: false, read: { status: "idle" } });
    expect(hydrated.conversations).toEqual({});
    expect(hydrated.vendorCharges).toEqual([]);
    expect(hydrated.chargeSummary).toEqual(store.getInitialState().chargeSummary);
    const raw = await storage.getItem(key);
    expect(raw).toContain('"version":13');
    expect(raw).not.toMatch(/"(netCents|shares|expenseLists|myExpenses|expenses|expenseDetails)":/);
  });

  it("drops vendor charges and today's sum from a persisted v12 row", async () => {
    const storage = createIdbStorage(`dividimos:${namespace}`, "app");
    await storage.setItem(
      key,
      JSON.stringify({
        version: 12,
        state: {
          ...ledgerState,
          ...nonLedgerState,
          vendorCharges: [vendorRow],
          chargeSummary: { cursor: null, complete: true, total: 1, receivedCount: 1, receivedTodayCents: 500 },
        },
      }),
    );
    const { useAppStore: store } = await import("./app-store");
    await store.persist.rehydrate();

    expect(store.getState().vendorCharges).toEqual([]);
    expect(store.getState().chargeSummary).toEqual(store.getInitialState().chargeSummary);
  });

  it("writes no ledger money, chat content or vendor charges to the IndexedDB row while retaining room metadata", async () => {
    const { useAppStore: store } = await import("./app-store");
    const storage = createIdbStorage(`dividimos:${namespace}`, "app");
    store.setState({
      ...ledgerState,
      vendorCharges: [vendorRow],
      ownPix: { kind: "ready", type: "email", hint: "a**@test.com" },
    });
    store.getState().setReceivedTodayCents(5_000);
    const raw = await storage.getItem(key);
    assert(raw !== null);
    expect(raw).not.toMatch(/"(netCents|amountCents|totalCents|shares|expenseLists|myExpenses|expenses|expenseDetails|conversations)":/);
    expect(raw).not.toContain(chatMessage.content);
    expect(JSON.parse(raw)).toEqual({
      version: 13,
      state: {
        ...metadata,
        groups: { g1: storedGroup },
        activity: receipts,
        assignmentRoomsByExpenseId: {},
        openAssignmentRoomsByGroupId: {},
        hostedAssignmentRooms: [],
      },
    });

    store.setState(nonLedgerState);
    const withOtherAmounts = await storage.getItem(key);
    assert(withOtherAmounts !== null);
    expect(JSON.parse(withOtherAmounts)).toMatchObject({ version: 13, state: nonLedgerState });

    vi.resetModules();
    const { useAppStore: reloaded } = await import("./app-store");
    await reloaded.persist.rehydrate();
    expect(reloaded.getState()).toMatchObject(nonLedgerState);
    expect(reloaded.getState().activity).toEqual({
      ...reloaded.getInitialState().activity, ...receipts,
    });
    expect(reloaded.getState().chargeSummary).toEqual(reloaded.getInitialState().chargeSummary);
  });
});

describe("migrateAppState", () => {
  it("drops group snapshots persisted before the erased-chat contract instead of backfilling them", () => {
    const legacyGroup: Record<string, unknown> = { ...snapshot("g1", []) };
    delete legacyGroup.expenseCount;
    delete legacyGroup.pairwiseEdges;

    const migrated = migrateAppState({
      groups: { g1: legacyGroup },
      groupOrder: ["g1"],
    }, 8);

    expect(migrated.groups).toEqual({});
    expect(migrated.groupOrder).toEqual([]);
  });

  it("preserves the absence of an overview when dropping v9 projections", () => {
    const restored = migrateAppState({ groups: { g1: snapshot("g1", []) } }, 9);
    expect(restored.groups.g1?.overview).toBeUndefined();
  });

  it("fills missing persisted fields with initial data", () => {
    const migrated = migrateAppState({}, 9);

    expect(migrated.groups).toEqual({});
    expect(migrated.me).toBeNull();
    expect(migrated.vendorCharges).toEqual([]);
  });
  it("normalizes the old activity read shape and discards expense pagination", () => {
    const migrated = migrateAppState({
      activity: { items: [], complete: false },
      expenseLists: {
        g1: {
          ids: ["e1", 4],
          oldestCursor: { createdAt: "2026-01-02T00:00:00Z", id: "e1" },
          complete: false,
        },
      },
    }, 8);

    expect(migrated.activity.read).toEqual({ status: "idle" });
    expect(migrated.expenseLists).toEqual({});
  });

  it("gives an activity slice persisted before read receipts existed empty id lists", () => {
    const migrated = migrateAppState({
      activity: { items: [], oldestId: null, complete: false, read: { status: "ready" } },
    }, 8);

    expect(migrated.activity.readIds).toEqual([]);
    expect(migrated.activity.dismissedIds).toEqual([]);
  });

  it("keeps a complete expense list shape when an expense arrives first", () => {
    useAppStore.getState().upsertExpense(summary("e1", "g1", "2026-01-01T00:00:00Z"));

    expect(useAppStore.getState().expenseLists.g1).toEqual({
      ids: ["e1"],
      cursor: null,
      complete: false,
      total: null,
    });
  });

  it("drops cached chat projections persisted before the erased-chat contract", () => {
    const migrated = migrateAppState({
      me,
      groups: { g1: snapshot("g1", []) },
      groupOrder: ["g1"],
      conversations: {
        g1: conversationState({ messages: [message("m1", "m1", "2026-01-02T10:00:00Z")] }),
      },
      lastBootstrapAt: "2026-01-01T00:00:00Z",
      lastBootstrappedAccountId: me.id,
    }, 8);

    expect(migrated.groups).toEqual({});
    expect(migrated.groupOrder).toEqual([]);
    expect(migrated.conversations).toEqual({});
    expect(migrated.lastBootstrapAt).toBeNull();
    expect(migrated.lastBootstrappedAccountId).toBeNull();
  });

  it("defaults isBot to false for users persisted before the field existed", () => {
    const legacyMe = {
      id: "u1",
      handle: "alice",
      name: "Alice",
      avatarUrl: null,
      customAvatarUrl: null,
      primaryGroupId: null,
      defaultCurrency: "EUR",
      locale: "en",
      timeZone: "UTC",
    };
    const legacyMember = {
      user: {
        id: "u2",
        handle: "bob",
        name: "Bob",
        avatarUrl: null,
      },
      role: "member" as const,
      joinedAt: "2026-01-01T00:00:00Z",
    };

    const migrated = migrateAppState({
      me: legacyMe,
      groups: {
        g1: {
          ...snapshot("g1", []),
          members: [legacyMember],
        },
      },
    }, 8);

    expect(migrated.me?.isBot).toBe(false);
  });

  it("backfills the archive lifecycle fields on snapshots persisted before version 7", () => {
    const legacyGroup: Record<string, unknown> = { ...snapshot("g1", []) };
    delete legacyGroup.archivedAt;
    delete legacyGroup.financialHistorySharedAt;
    delete legacyGroup.formerMembers;

    const migrated = migrateAppState({
      groups: { g1: legacyGroup },
      groupOrder: ["g1"],
    }, 9);

    expect(migrated.groups.g1?.archivedAt).toBeNull();
    expect(migrated.groups.g1?.financialHistorySharedAt).toBeNull();
    expect(migrated.groups.g1?.formerMembers).toEqual([]);
  });

  it("keeps persisted lifecycle values when present", () => {
    const archivedSnapshot = snapshot("g1", [], {
      archivedAt: "2026-09-10T08:00:00.000Z",
      financialHistorySharedAt: "2026-09-09T08:00:00.000Z",
      formerGuests: [],
      formerMembers: [{ id: "u2", handle: "bob", name: "Bob", avatarUrl: null, isBot: false }],
    });

    const migrated = migrateAppState({
      groups: { g1: archivedSnapshot },
      groupOrder: ["g1"],
    }, 9);

    expect(migrated.groups.g1?.archivedAt).toBe("2026-09-10T08:00:00.000Z");
    expect(migrated.groups.g1?.financialHistorySharedAt).toBe("2026-09-09T08:00:00.000Z");
    expect(migrated.groups.g1?.formerMembers).toEqual([
      { id: "u2", handle: "bob", name: "Bob", avatarUrl: null, isBot: false },
    ]);
  });
});

describe("settlement details", () => {
  it("keys reads by settlement id", () => {
    expect(settlementReadKey("set-1")).toBe("settlement:set-1");
  });

  it("stores one detail per settlement id", () => {
    const detail = settlementDetail("set-1", "g1");
    useAppStore.getState().applySettlementDetail(detail);

    expect(useAppStore.getState().settlementDetails["set-1"]).toEqual(detail);
  });

  it("never lets a confirmed response overwrite a cached voided record", () => {
    const voided = settlementDetail("set-1", "g1", {
      status: "voided",
      voidedAt: "2026-09-07T10:00:00.000Z",
    });
    useAppStore.getState().applySettlementDetail(voided);

    useAppStore.getState().applySettlementDetail(settlementDetail("set-1", "g1"));

    expect(useAppStore.getState().settlementDetails["set-1"]).toEqual(voided);
  });

  it("lets an authoritative void overwrite a cached confirmed record", () => {
    useAppStore.getState().applySettlementDetail(settlementDetail("set-1", "g1"));

    const voided = settlementDetail("set-1", "g1", {
      status: "voided",
      voidedAt: "2026-09-07T10:00:00.000Z",
    });
    useAppStore.getState().applySettlementDetail(voided);

    expect(useAppStore.getState().settlementDetails["set-1"]).toEqual(voided);
  });

  it("prunes a group's details on removeGroup", () => {
    useAppStore.getState().applyLedgerBootstrap({
      me,
      serverTime: "2026-01-06T00:00:00Z",
      groups: [metadataOfSnapshot(snapshot("g1", []))],
    });
    useAppStore.getState().applySettlementDetail(settlementDetail("set-keep", "g1"));
    useAppStore.getState().applySettlementDetail(settlementDetail("set-other", "g2"));

    useAppStore.getState().removeGroup("g1");

    expect(useAppStore.getState().settlementDetails["set-keep"]).toBeUndefined();
    expect(useAppStore.getState().settlementDetails["set-other"]).toBeDefined();
  });

  it("clears every detail on reset", () => {
    useAppStore.getState().applySettlementDetail(settlementDetail("set-1", "g1"));

    useAppStore.getState().reset();

    expect(useAppStore.getState().settlementDetails).toEqual({});
  });

  it("keeps details out of persisted migrations", () => {
    const migrated = migrateAppState({
      me,
      groups: {},
      groupOrder: [],
      expenseLists: {},
      expenses: {},
      expenseDetails: {},
    }, 9);

    expect(migrated.settlementDetails).toEqual({});
  });
});

describe("applyActivity", () => {
  it("prunes local dismissed and read ids to the cached window", () => {
    useAppStore.getState().dismissEvent(7);
    useAppStore.getState().markEventRead(8);

    useAppStore.getState().applyActivity({
      items: [event(8, "2026-09-18T12:00:00.000Z"), event(9, "2026-09-19T12:00:00.000Z")],
      complete: true,
      oldestWireId: 8,
    });

    expect(useAppStore.getState().activity.dismissedIds).toEqual([]);
    expect(useAppStore.getState().activity.readIds).toEqual([8]);
  });

  it("pages from the oldest wire id even when that row was left out", () => {
    useAppStore.getState().applyActivity({ items: [event(9, "2026-09-19T12:00:00.000Z")], complete: false, oldestWireId: 4 });
    expect(useAppStore.getState().activity.oldestId).toBe(4);

    useAppStore.getState().applyActivity({ items: [event(12, "2026-09-20T12:00:00.000Z")], complete: false, oldestWireId: 12 });
    expect(useAppStore.getState().activity.oldestId).toBe(4);
    expect(useAppStore.getState().activity.items.map(({ id }) => id)).toEqual([12, 9]);
  });
});
