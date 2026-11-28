import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ExpenseDetail, GroupSnapshot, Me, Settlement } from "@/types/ledger";
import type {
  AssignmentRoomSummary,
  HostedAssignmentRoom,
  OpenAssignmentRoom,
} from "@/types/assignment-room";
import {
  expensePageReadKey,
  expenseReadKey,
  groupReadKey,
  MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY,
  openAssignmentRoomsReadKey,
  settlementReadKey,
  useAppStore,
} from "@/stores/app-store";
import { rpc } from "./client";
import {
  invalidateSyncReads,
  loadPlaintextActivity as loadActivity,
  loadPlaintextConversation as loadConversation,
  loadMorePlaintextExpenses as loadMoreExpenses,
  refreshPlaintextExpense as refreshExpense,
  refreshPlaintextGroup as refreshGroup,
  refreshHostedAssignmentRooms,
  refreshMyOpenAssignmentRooms,
  refreshOpenAssignmentRooms,
  refreshPlaintextSettlement as refreshSettlement,
} from "./refresh";
import { LedgerError } from "./errors";

const clientState = vi.hoisted(() => ({ authGeneration: 0 }));
vi.mock("./client", () => ({
  rpc: vi.fn(),
  getAuthGeneration: () => clientState.authGeneration,
  onAuthGenerationChange: () => () => {},
}));

const ME: Me = {
  id: "user-me",
  handle: "me_user",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
  pixKeyType: "email",
  pixKeyHint: "me@example.com",
  onboarded: true,
  notificationPreferences: { expenses: true, settlements: true, nudges: true },
};

function snapshot(groupId: string, ledgerVersion: number): GroupSnapshot {
  return {
    group: {
      id: groupId,
      kind: "group",
      name: "Viagem",
      creatorId: ME.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: ledgerVersion,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-01T00:00:00.000Z",
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
  };
}

function expenseDetail(): ExpenseDetail {
  const current = {
    expenseId: "e1",
    versionNo: 1,
    authorId: ME.id,
    occurredOn: "2026-01-01",
    title: "Almoço",
    merchantName: null,
    expenseType: "single_amount" as const,
    totalCents: 100,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    payload: {
      items: [],
      participants: [{ kind: "user" as const, userId: ME.id }],
      shares: [100],
      payers: [{ participantIndex: 0, amountCents: 100 }],
      itemAssignments: null,
      splitMethod: "fixed" as const,
    },
    changeSummary: null,
    createdAt: "2026-01-01T00:00:00Z",
  };
  return {
    expense: {
      id: "e1",
      groupId: "g1",
      creatorId: ME.id,
      status: "active",
      currentVersionNo: 1,
      occurredOn: "2026-01-01",
      createdAt: "2026-01-01T00:00:00Z",
      deletedAt: null,
      deletedBy: null,
    },
    current,
    versions: [current],
    participants: [],
    group: { id: "g1", name: "Grupo", kind: "group" },
  };
}

function openRoom(): OpenAssignmentRoom {
  return {
    id: "00000000-0000-4000-8000-000000000009",
    groupId: "g1",
    status: "open",
    revision: 1,
    title: "Almoço",
    occurredOn: "2026-09-19",
    totalCents: 111,
    host: { id: "user-me", handle: "me_user", name: "Eu Mesmo", avatarUrl: null, isBot: false },
    createdAt: "2026-09-19T12:00:00.000Z",
    itemCount: 2,
    ownedItemCount: 0,
    claimers: [],
    expenseId: null,
    joined: false,
  };
}

function memberSnapshot(groupId: string, ledgerVersion: number): GroupSnapshot {
  return {
    ...snapshot(groupId, ledgerVersion),
    members: [
      {
        groupId,
        userId: ME.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: "2026-01-01T00:00:00.000Z",
        user: ME,
      },
    ],
  };
}

type SnapshotResolver = (value: GroupSnapshot | PromiseLike<GroupSnapshot>) => void;

const resolvers: SnapshotResolver[] = [];

describe("refreshGroup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.authGeneration = 0;
    resolvers.length = 0;
    invalidateSyncReads();
    useAppStore.getState().reset();
    vi.mocked(rpc).mockImplementation(async (name: unknown) => {
      if (name === "list_open_assignment_rooms") return [];
      const { promise, resolve } = Promise.withResolvers<GroupSnapshot>();
      resolvers.push(resolve);
      return await promise;
    });
  });

  it("schedules one trailing-edge follow-up and returns its promise to later callers", async () => {
    useAppStore.setState({ me: ME });
    useAppStore.getState().applyGroup(memberSnapshot("g1", 6));

    const first = refreshGroup("g1");
    expect(rpc).toHaveBeenCalledTimes(2);

    const second = refreshGroup("g1");
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(second).not.toBe(first);

    resolvers[0]?.(snapshot("g1", 5));
    await first;
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));

    expect(rpc).toHaveBeenCalledTimes(4);
    expect(useAppStore.getState().groups.g1?.group.ledgerVersion).toBe(6);

    resolvers[1]?.(snapshot("g1", 7));
    await second;

    expect(useAppStore.getState().groups.g1?.group.ledgerVersion).toBe(7);
  });

  it("shares a single follow-up among callers arriving during the same flight", async () => {
    useAppStore.setState({ me: ME });
    useAppStore.getState().applyGroup(memberSnapshot("g1", 6));

    const first = refreshGroup("g1");
    const second = refreshGroup("g1");
    const third = refreshGroup("g1");
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(second).toBe(third);

    resolvers[0]?.(memberSnapshot("g1", 7));
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));
    expect(rpc).toHaveBeenCalledTimes(4);

    resolvers[1]?.(memberSnapshot("g1", 8));
    await Promise.all([first, second, third]);

    expect(useAppStore.getState().groups.g1?.group.ledgerVersion).toBe(8);
  });

  it("reads open rooms alongside the overview and settles only after both", async () => {
    const overview = Promise.withResolvers<GroupSnapshot>();
    const rooms = Promise.withResolvers<OpenAssignmentRoom[]>();
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms" ? rooms.promise : overview.promise,
    );

    const refresh = refreshGroup("g1");
    expect(rpc).toHaveBeenCalledWith(
      "list_open_assignment_rooms",
      { p_group_id: "g1" },
      expect.any(Function),
    );
    expect(rpc).toHaveBeenCalledWith(
      "get_group_overview_v2",
      { p_group_id: "g1" },
      expect.any(Function),
    );

    let settled = false;
    void refresh.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );

    overview.resolve(snapshot("g1", 3));
    await vi.waitFor(() =>
      expect(useAppStore.getState().reads[groupReadKey("g1")]).toEqual({ status: "ready" }),
    );
    expect(settled).toBe(false);

    rooms.reject(new LedgerError("network"));
    await expect(refresh).resolves.toBeUndefined();
    expect(useAppStore.getState().reads[openAssignmentRoomsReadKey("g1")]).toEqual({
      status: "error",
      code: "network",
    });
    expect(useAppStore.getState().groups.g1?.group.ledgerVersion).toBe(3);
  });

  it("publishes open rooms under their group key", async () => {
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms" ? [openRoom()] : snapshot("g1", 2),
    );

    await refreshGroup("g1");

    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]);
    expect(useAppStore.getState().reads[openAssignmentRoomsReadKey("g1")]).toEqual({
      status: "ready",
    });
  });

  it("still rejects with the overview failure when the open-rooms read succeeds", async () => {
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms"
        ? []
        : Promise.reject(new LedgerError("unauthenticated")),
    );

    await expect(refreshGroup("g1")).rejects.toMatchObject({ code: "unauthenticated" });
    expect(useAppStore.getState().reads[groupReadKey("g1")]).toEqual({
      status: "error",
      code: "unauthenticated",
    });
  });

  it("issues the open-rooms read for an accepted DM member and skips pending invitations", async () => {
    const member = memberSnapshot("g1", 2);
    const dm = { ...member, group: { ...member.group, kind: "dm" as const } };
    const invited = {
      ...dm,
      members: [
        {
          groupId: "g1",
          userId: ME.id,
          status: "invited" as const,
          invitedBy: null,
          acceptedAt: null,
          user: ME,
        },
      ],
    };
    useAppStore.setState({ me: ME, groups: { g1: dm } });
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms" ? [] : dm,
    );

    await refreshGroup("g1");
    expect(rpc).toHaveBeenCalledWith(
      "list_open_assignment_rooms",
      { p_group_id: "g1" },
      expect.any(Function),
    );

    useAppStore.setState({ groups: { g1: invited } });
    vi.mocked(rpc).mockClear();
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms" ? [] : invited,
    );
    await refreshGroup("g1");
    expect(rpc).not.toHaveBeenCalledWith(
      "list_open_assignment_rooms",
      expect.anything(),
      expect.anything(),
    );
  });

  it("issues the open-rooms read for an accepted member's group", async () => {
    useAppStore.setState({ me: ME });
    useAppStore.getState().applyGroup(memberSnapshot("g1", 2));
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms" ? [] : memberSnapshot("g1", 3),
    );

    await refreshGroup("g1");

    expect(rpc).toHaveBeenCalledWith(
      "list_open_assignment_rooms",
      { p_group_id: "g1" },
      expect.any(Function),
    );
  });

  it("drops a stale rooms read superseded by a newer generation", async () => {
    const staleRooms = Promise.withResolvers<OpenAssignmentRoom[]>();
    const freshRooms = Promise.withResolvers<OpenAssignmentRoom[]>();
    let roomsCall = 0;
    vi.mocked(rpc).mockImplementation(async (name: unknown) => {
      if (name !== "list_open_assignment_rooms") return snapshot("g1", 2);
      roomsCall += 1;
      return roomsCall === 1 ? staleRooms.promise : freshRooms.promise;
    });

    const stale = refreshGroup("g1");
    clientState.authGeneration = 1;
    invalidateSyncReads();
    const fresh = refreshGroup("g1");

    freshRooms.resolve([openRoom()]);
    await fresh;
    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]);

    staleRooms.resolve([{ ...openRoom(), id: "00000000-0000-4000-8000-000000000010" }]);
    await stale;
    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]);
  });
});

describe("refreshOpenAssignmentRooms", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.authGeneration = 0;
    invalidateSyncReads();
    useAppStore.getState().reset();
  });

  it("publishes the list and marks the read ready", async () => {
    useAppStore.setState({ me: ME, groups: { g1: memberSnapshot("g1", 2) } });
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms" ? [openRoom()] : snapshot("g1", 2),
    );

    await refreshOpenAssignmentRooms("g1");

    expect(rpc).toHaveBeenCalledWith(
      "list_open_assignment_rooms",
      { p_group_id: "g1" },
      expect.any(Function),
    );
    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]);
    expect(useAppStore.getState().reads[openAssignmentRoomsReadKey("g1")]).toEqual({
      status: "ready",
    });
  });

  it("reads rooms for an accepted DM member and skips viewers without accepted membership", async () => {
    const member = memberSnapshot("g1", 2);
    const dm = { ...member, group: { ...member.group, kind: "dm" as const } };
    const invited = {
      ...dm,
      members: [
        {
          groupId: "g1",
          userId: ME.id,
          status: "invited" as const,
          invitedBy: null,
          acceptedAt: null,
          user: ME,
        },
      ],
    };

    useAppStore.setState({ me: ME, groups: { g1: dm } });
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms" ? [] : snapshot("g1", 2),
    );
    await refreshOpenAssignmentRooms("g1");
    expect(rpc).toHaveBeenCalledWith(
      "list_open_assignment_rooms",
      { p_group_id: "g1" },
      expect.any(Function),
    );

    useAppStore.setState({ groups: { g1: invited } });
    vi.mocked(rpc).mockClear();
    await refreshOpenAssignmentRooms("g1");
    expect(rpc).not.toHaveBeenCalled();
    expect(useAppStore.getState().reads[openAssignmentRoomsReadKey("g1")]).toEqual({
      status: "ready",
    });
  });

  it("shares one in-flight read among concurrent callers", async () => {
    const pending = Promise.withResolvers<OpenAssignmentRoom[]>();
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms" ? pending.promise : snapshot("g1", 2),
    );

    const first = refreshOpenAssignmentRooms("g1");
    const second = refreshOpenAssignmentRooms("g1");
    expect(second).toBe(first);
    expect(rpc).toHaveBeenCalledTimes(1);

    pending.resolve([openRoom()]);
    await Promise.all([first, second]);
    expect(rpc).toHaveBeenCalledTimes(1);

    await refreshOpenAssignmentRooms("g1");
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("resolves with the failure recorded in the read state", async () => {
    vi.mocked(rpc).mockRejectedValueOnce(new LedgerError("network"));

    await expect(refreshOpenAssignmentRooms("g1")).resolves.toBeUndefined();

    expect(useAppStore.getState().reads[openAssignmentRoomsReadKey("g1")]).toEqual({
      status: "error",
      code: "network",
    });
  });
});

describe("refreshHostedAssignmentRooms", () => {
  function hosted(ownedItemCount: number): HostedAssignmentRoom {
    return {
      id: "00000000-0000-4000-8000-000000000009",
      groupId: null,
      groupName: null,
      status: "open",
      revision: ownedItemCount + 1,
      title: "Bar do Zé",
      occurredOn: "2026-09-27",
      totalCents: 111,
      host: { id: "user-me", handle: "me_user", name: "Eu Mesmo", avatarUrl: null, isBot: false },
      createdAt: "2026-09-27T12:00:00.000Z",
      itemCount: 2,
      ownedItemCount,
      claimers: [],
      expenseId: null,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    clientState.authGeneration = 0;
    invalidateSyncReads();
    useAppStore.getState().reset();
  });

  it("coalesces refreshes during a read into one follow-up that publishes the newer list", async () => {
    const first = Promise.withResolvers<HostedAssignmentRoom[]>();
    const second = Promise.withResolvers<HostedAssignmentRoom[]>();
    vi.mocked(rpc)
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(second.promise as never);

    const initial = refreshHostedAssignmentRooms();
    const followUp = refreshHostedAssignmentRooms();
    expect(refreshHostedAssignmentRooms()).toBe(followUp);
    expect(rpc).toHaveBeenCalledTimes(1);

    first.resolve([hosted(0)]);
    await initial;
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    second.resolve([hosted(1)]);
    await followUp;

    expect(useAppStore.getState().hostedAssignmentRooms).toEqual([hosted(1)]);
  });

  it("drops a queued follow-up after sign-out", async () => {
    const first = Promise.withResolvers<HostedAssignmentRoom[]>();
    vi.mocked(rpc).mockReturnValueOnce(first.promise as never);

    refreshHostedAssignmentRooms();
    const followUp = refreshHostedAssignmentRooms();
    clientState.authGeneration += 1;
    first.resolve([hosted(0)]);
    await followUp;

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().hostedAssignmentRooms).toEqual([]);
  });
});

describe("refreshMyOpenAssignmentRooms", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.authGeneration = 0;
    invalidateSyncReads();
    useAppStore.getState().reset();
  });

  it("publishes every accepted group's list under one read key", async () => {
    useAppStore.setState({
      me: ME,
      groups: { g1: memberSnapshot("g1", 2), g2: memberSnapshot("g2", 2) },
    });
    vi.mocked(rpc).mockResolvedValueOnce([
      openRoom(),
      { ...openRoom(), id: "00000000-0000-4000-8000-000000000010", groupId: "g2" },
    ] as never);

    await refreshMyOpenAssignmentRooms();

    expect(rpc).toHaveBeenCalledWith(
      "list_my_open_assignment_rooms",
      {},
      expect.any(Function),
    );
    expect(useAppStore.getState().openAssignmentRoomsByGroupId).toEqual({
      g1: [openRoom()],
      g2: [{ ...openRoom(), id: "00000000-0000-4000-8000-000000000010", groupId: "g2" }],
    });
    expect(useAppStore.getState().reads[MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY]).toEqual({
      status: "ready",
    });
  });

  it("coalesces refreshes during a read into one follow-up", async () => {
    useAppStore.setState({ me: ME, groups: { g1: memberSnapshot("g1", 2) } });
    const first = Promise.withResolvers<OpenAssignmentRoom[]>();
    const second = Promise.withResolvers<OpenAssignmentRoom[]>();
    vi.mocked(rpc)
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(second.promise as never);

    const initial = refreshMyOpenAssignmentRooms();
    const followUp = refreshMyOpenAssignmentRooms();
    expect(refreshMyOpenAssignmentRooms()).toBe(followUp);
    expect(rpc).toHaveBeenCalledTimes(1);

    first.resolve([openRoom()]);
    await initial;
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    second.resolve([{ ...openRoom(), revision: 2 }]);
    await followUp;

    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([
      { ...openRoom(), revision: 2 },
    ]);
  });

  it("keeps a group's fresh per-group list over a stale aggregate response", async () => {
    useAppStore.setState({ me: ME, groups: { g1: memberSnapshot("g1", 2) } });
    const aggregate = Promise.withResolvers<OpenAssignmentRoom[]>();
    const perGroup = Promise.withResolvers<OpenAssignmentRoom[]>();
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_my_open_assignment_rooms" ? aggregate.promise : perGroup.promise,
    );

    const aggregateRead = refreshMyOpenAssignmentRooms();
    const groupRead = refreshOpenAssignmentRooms("g1");
    perGroup.resolve([openRoom()]);
    await groupRead;
    aggregate.resolve([]);
    await aggregateRead;

    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]);
    expect(useAppStore.getState().reads[MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY]).toEqual({
      status: "ready",
    });
  });

  it("drops a queued follow-up after sign-out", async () => {
    const first = Promise.withResolvers<OpenAssignmentRoom[]>();
    vi.mocked(rpc).mockReturnValueOnce(first.promise as never);

    refreshMyOpenAssignmentRooms();
    const followUp = refreshMyOpenAssignmentRooms();
    clientState.authGeneration += 1;
    first.resolve([openRoom()]);
    await followUp;

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().openAssignmentRoomsByGroupId).toEqual({});
  });

  it("resolves with the failure recorded in the read state", async () => {
    vi.mocked(rpc).mockRejectedValueOnce(new LedgerError("network"));

    await expect(refreshMyOpenAssignmentRooms()).resolves.toBeUndefined();

    expect(useAppStore.getState().reads[MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY]).toEqual({
      status: "error",
      code: "network",
    });
  });
});


describe("refreshExpense", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.authGeneration = 0;
    invalidateSyncReads();
    useAppStore.getState().reset();
  });

  it("installs detail and room metadata from one contextual RPC", async () => {
    vi.mocked(rpc).mockResolvedValueOnce({
      detail: expenseDetail(),
      assignmentRoom: { id: "room-1", hostUserId: ME.id },
    } as never);

    await refreshExpense("e1");

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      "get_expense_context",
      { p_expense_id: "e1" },
      expect.any(Function),
    );
    expect(useAppStore.getState().expenseDetails.e1).toBeDefined();
    expect(useAppStore.getState().assignmentRoomsByExpenseId.e1).toEqual({
      id: "room-1",
      hostUserId: ME.id,
    });
    expect(useAppStore.getState().reads[expenseReadKey("e1")]).toEqual({
      status: "ready",
    });
  });
});
describe("loadConversation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.authGeneration = 0;
    useAppStore.getState().reset();
    useAppStore.setState({ me: ME, groups: { g1: snapshot("g1", 2) } });
  });

  it("reads the v2 conversation and keeps each room event's summary", async () => {
    const listed = openRoom();
    const summary: AssignmentRoomSummary = {
      id: listed.id,
      groupId: listed.groupId,
      status: "closed",
      revision: 5,
      title: listed.title,
      occurredOn: listed.occurredOn,
      totalCents: listed.totalCents,
      host: listed.host,
      createdAt: listed.createdAt,
      itemCount: listed.itemCount,
      ownedItemCount: listed.ownedItemCount,
      claimers: listed.claimers,
      expenseId: listed.expenseId,
    };
    const conversation: Conversation = {
      messages: [],
      messageCursor: null,
      messagesComplete: true,
      events: [
        {
          id: 7,
          groupId: "g1",
          actorId: ME.id,
          kind: "assignment_room_opened",
          expenseId: null,
          settlementId: null,
          subjectUserId: null,
          payload: { roomId: summary.id },
          createdAt: "2026-09-19T12:00:00.000Z",
          actor: null,
          expenseTitle: null,
          assignmentRoom: summary,
        },
      ],
      eventCursor: null,
      eventsComplete: true,
      readWatermark: null,
    };
    vi.mocked(rpc).mockResolvedValue(conversation);

    await loadConversation("g1");

    expect(rpc).toHaveBeenCalledWith(
      "get_conversation_v2",
      expect.objectContaining({ p_group_id: "g1" }),
      expect.any(Function),
    );
    expect(useAppStore.getState().assignmentRoomSummaries[summary.id]).toEqual(summary);
  });
});

describe("loadActivity", () => {
  beforeEach(() => {
    clientState.authGeneration = 0;
    useAppStore.getState().reset();
  });

  it("publishes rows and marks completeness only from a successful short page", async () => {
    vi.mocked(rpc).mockResolvedValueOnce([] as never);

    await loadActivity();

    const activity = useAppStore.getState().activity;
    expect(activity.read).toEqual({ status: "ready" });
    expect(activity.complete).toBe(true);
  });

  it("records the failure code and keeps existing rows", async () => {
    vi.mocked(rpc).mockResolvedValueOnce([
      {
        id: 7,
        groupId: "g1",
        actorId: null,
        kind: "nudge",
        expenseId: null,
        settlementId: null,
        subjectUserId: null,
        payload: {},
        createdAt: "2026-01-01T00:00:00.000Z",
        actor: null,
        expenseTitle: null,
      },
    ] as never);
    await loadActivity();

    vi.mocked(rpc).mockRejectedValueOnce(new LedgerError("network"));
    await expect(loadActivity()).rejects.toThrow();

    const activity = useAppStore.getState().activity;
    expect(activity.read).toEqual({ status: "error", code: "network" });
    expect(activity.items).toHaveLength(1);
  });

  it("ignores a result from the previous auth generation", async () => {
    const first = Promise.withResolvers<unknown>();
    const second = Promise.withResolvers<unknown>();
    vi.mocked(rpc)
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(second.promise as never);

    const oldRead = loadActivity();
    clientState.authGeneration = 1;
    const currentRead = loadActivity();

    first.reject(new LedgerError("network"));
    await expect(oldRead).resolves.toBeUndefined();
    expect(useAppStore.getState().activity.read).toEqual({ status: "loading" });

    second.resolve([]);
    await currentRead;
    expect(useAppStore.getState().activity.read).toEqual({ status: "ready" });
  });
});

describe("resource read state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.authGeneration = 0;
    resolvers.length = 0;
    invalidateSyncReads();
    useAppStore.getState().reset();
    vi.mocked(rpc).mockImplementation(async (name: unknown) => {
      if (name === "list_open_assignment_rooms") return [];
      const { promise, resolve } = Promise.withResolvers<GroupSnapshot>();
      resolvers.push(resolve);
      return await promise;
    });
  });

  it("lets a newer read own the state when an older one settles late", async () => {
    useAppStore.getState().applyGroup(snapshot("g1", 1));

    const first = refreshGroup("g1");
    // The follow-up is the newer attempt for this resource.
    const second = refreshGroup("g1");

    resolvers[0]?.(snapshot("g1", 2));
    await first;
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));

    // While the newer read is in flight the resource is loading, even though
    // the older one just finished successfully.
    expect(useAppStore.getState().reads[groupReadKey("g1")]).toEqual({ status: "loading" });

    resolvers[1]?.(snapshot("g1", 3));
    await second;
    expect(useAppStore.getState().reads[groupReadKey("g1")]).toEqual({ status: "ready" });
  });

  it("keeps the cursor and rows when an older expense page fails", async () => {
    useAppStore.setState({
      expenseLists: {
        g1: { ids: ["e1"], cursor: { createdAt: "2026-01-02T00:00:00Z", id: "e1" }, complete: false, total: null },
      },
    });

    vi.mocked(rpc).mockRejectedValueOnce(new LedgerError("network"));
    await expect(loadMoreExpenses("g1")).rejects.toThrow();

    const list = useAppStore.getState().expenseLists.g1;
    expect(list?.ids).toEqual(["e1"]);
    expect(list?.cursor).toEqual({ createdAt: "2026-01-02T00:00:00Z", id: "e1" });
    expect(list?.complete).toBe(false);
    expect(useAppStore.getState().reads[expensePageReadKey("g1")]).toEqual({
      status: "error",
      code: "network",
    });
  });
});

function settlementFixture(overrides: Partial<Settlement> = {}): Settlement {
  return {
    id: "set-1",
    operationId: "op-1",
    groupId: "g1",
    fromUserId: "user-a",
    toUserId: "user-b",
    amountCents: 3000,
    status: "confirmed",
    createdBy: "user-a",
    createdAt: "2026-09-06T12:00:00.000Z",
    confirmedAt: "2026-09-06T12:00:00.000Z",
    voidedAt: null,
    voidedBy: null,
    ...overrides,
  };
}

describe("refreshSettlement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.authGeneration = 0;
    invalidateSyncReads();
    useAppStore.getState().reset();
  });

  it("publishes the authoritative record for the current account", async () => {
    vi.mocked(rpc).mockResolvedValue(settlementFixture({ amountCents: 4500 }));

    await refreshSettlement("set-1");

    expect(rpc).toHaveBeenCalledWith(
      "get_settlement",
      { p_settlement_id: "set-1" },
      expect.any(Function),
    );
    expect(useAppStore.getState().settlementDetails["set-1"]?.amountCents).toBe(4500);
    expect(useAppStore.getState().reads[settlementReadKey("set-1")]).toEqual({ status: "ready" });
  });

  it("never publishes when the auth generation changed mid-read", async () => {
    const { promise, resolve } = Promise.withResolvers<Settlement>();
    vi.mocked(rpc).mockReturnValue(promise);

    const pending = refreshSettlement("set-1");
    clientState.authGeneration = 1;
    resolve(settlementFixture());
    await pending;

    expect(useAppStore.getState().settlementDetails["set-1"]).toBeUndefined();
    expect(useAppStore.getState().reads[settlementReadKey("set-1")]).toEqual({ status: "loading" });
  });

  it("removes the cached detail and exposes the error on settlement_not_found", async () => {
    useAppStore.getState().applySettlementDetail(settlementFixture());
    vi.mocked(rpc).mockRejectedValue(new LedgerError("settlement_not_found"));

    await expect(refreshSettlement("set-1")).rejects.toThrow();

    expect(useAppStore.getState().settlementDetails["set-1"]).toBeUndefined();
    expect(useAppStore.getState().reads[settlementReadKey("set-1")]).toEqual({
      status: "error",
      code: "settlement_not_found",
    });
  });

  it("removes the cached detail on not_a_member denials", async () => {
    useAppStore.getState().applySettlementDetail(settlementFixture());
    vi.mocked(rpc).mockRejectedValue(new LedgerError("not_a_member"));

    await expect(refreshSettlement("set-1")).rejects.toThrow();

    expect(useAppStore.getState().settlementDetails["set-1"]).toBeUndefined();
    expect(useAppStore.getState().reads[settlementReadKey("set-1")]).toEqual({
      status: "error",
      code: "not_a_member",
    });
  });

  it("keeps the cached detail behind a retry warning on network failure", async () => {
    const cached = settlementFixture();
    useAppStore.getState().applySettlementDetail(cached);
    vi.mocked(rpc).mockRejectedValue(new LedgerError("network"));

    await expect(refreshSettlement("set-1")).rejects.toThrow();

    expect(useAppStore.getState().settlementDetails["set-1"]).toEqual(cached);
    expect(useAppStore.getState().reads[settlementReadKey("set-1")]).toEqual({
      status: "error",
      code: "network",
    });
  });

  it("shares one in-flight read among concurrent callers", async () => {
    const { promise, resolve } = Promise.withResolvers<Settlement>();
    vi.mocked(rpc).mockReturnValue(promise);

    const first = refreshSettlement("set-1");
    const second = refreshSettlement("set-1");
    expect(second).toBe(first);
    expect(rpc).toHaveBeenCalledTimes(1);

    resolve(settlementFixture());
    await Promise.all([first, second]);

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().settlementDetails["set-1"]?.id).toBe("set-1");
  });
});

describe("group refresh settlement details", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.authGeneration = 0;
    resolvers.length = 0;
    invalidateSyncReads();
    useAppStore.getState().reset();
  });

  it("refreshes a loaded detail whose record left the snapshot after a version bump", async () => {
    useAppStore.setState({ me: ME });
    useAppStore.getState().applyGroup(memberSnapshot("g1", 6));
    useAppStore.getState().applySettlementDetail(settlementFixture());

    vi.mocked(rpc).mockImplementation(async (name: unknown) => {
      if (name === "list_open_assignment_rooms") return [];
      if (name === "get_settlement") return settlementFixture({ status: "voided" });
      return snapshot("g1", 7);
    });

    await refreshGroup("g1");

    expect(rpc).toHaveBeenCalledWith(
      "get_settlement",
      { p_settlement_id: "set-1" },
      expect.any(Function),
    );
    expect(useAppStore.getState().settlementDetails["set-1"]?.status).toBe("voided");
  });

  it("skips loaded details the fresh snapshot already matches", async () => {
    const cached = settlementFixture();
    useAppStore.setState({ me: ME });
    useAppStore.getState().applyGroup(memberSnapshot("g1", 6));
    useAppStore.getState().applySettlementDetail(cached);

    const fresh = { ...snapshot("g1", 7), settlements: [cached] };
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms" ? [] : fresh,
    );

    await refreshGroup("g1");

    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).not.toHaveBeenCalledWith("get_settlement", expect.anything(), expect.anything());
    expect(useAppStore.getState().settlementDetails["set-1"]).toEqual(cached);
  });

  it("skips detail reads when the group version did not change", async () => {
    const cached = settlementFixture();
    const unchanged = { ...memberSnapshot("g1", 7), settlements: [] };
    useAppStore.setState({ me: ME });
    useAppStore.getState().applyGroup(unchanged);
    useAppStore.getState().applySettlementDetail(cached);

    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms" ? [] : unchanged,
    );

    await refreshGroup("g1");

    expect(rpc).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().settlementDetails["set-1"]).toEqual(cached);
  });

  it("does not read every historical settlement card, only loaded details", async () => {
    useAppStore.setState({ me: ME });
    useAppStore.getState().applyGroup(memberSnapshot("g1", 6));

    const historical = [
      settlementFixture({ id: "set-old-1" }),
      settlementFixture({ id: "set-old-2" }),
    ];
    useAppStore
      .getState()
      .applyGroup({ ...memberSnapshot("g1", 7), settlements: historical });

    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms"
        ? []
        : { ...snapshot("g1", 8), settlements: historical },
    );

    await refreshGroup("g1");

    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
