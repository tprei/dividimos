import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/account/application/connect-contexts";
import type { ChargePage, Charge } from "@/settlements/domain/charge";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import type { RoomSummary, OpenRoom } from "@/rooms/domain/room";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { useAppStore } from "@/store/app-store";
import { MY_OPEN_ROOMS_READ_KEY, openRoomsReadKey } from "@/store/read-keys";
import { rpc } from "@/shared/backend/rpc";
import type * as EncryptedLedgerRefresh from "@/groups/application/read-group";
import { readGroup } from "@/groups/application/read-group";
import { loadGroup } from "@/groups/application/load-group";
import {
  invalidateSyncReads,
  loadHostedRooms,
  loadMyOpenRooms,
  loadOpenRooms,
} from "@/rooms/application/load-rooms";
import { loadCharges } from "@/settlements/application/load-charges";
import type * as VendorCharges from "@/settlements/application/open-charges";
import { loadReceivedTodayCents, openChargePage, vendorAccount } from "@/settlements/application/open-charges";
import { RequestError } from "@/shared/kernel/request-error";

const clientState = vi.hoisted(() => ({ authGeneration: 0 }));
vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
}));
vi.mock("@/shared/backend/session", () => ({
  getAuthGeneration: () => clientState.authGeneration,
  onAuthGenerationChange: () => () => {},
}));
vi.mock("@/groups/application/read-group", async (importOriginal) => ({
  ...(await importOriginal<typeof EncryptedLedgerRefresh>()),
  readGroup: vi.fn(async () => undefined),
}));
vi.mock("./open-room-summary", () => ({ openListedRoomSummary: (room: unknown) => Promise.resolve(room) }));
// Breaks the chat-reconcile -> refresh import cycle, which otherwise bypasses the mock above.
vi.mock("@/conversations/application/catch-up-chat", () => ({
  catchUpChat: vi.fn(),
}));
vi.mock("@/settlements/application/open-charges", async (importOriginal) => ({
  ...(await importOriginal<typeof VendorCharges>()),
  vendorAccount: vi.fn(),
  openChargePage: vi.fn(),
  loadReceivedTodayCents: vi.fn(),
}));

const ME: Me = {
  id: "user-me",
  handle: "me_user",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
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
    formerGuests: [],
    formerMembers: [],
  };
}

function openRoom(): OpenRoom {
  return {
    id: "00000000-0000-4000-8000-000000000009",
    groupId: "g1",
    status: "open",
    revision: 1,
    locked: false,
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

describe("loadGroup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientState.authGeneration = 0;
    invalidateSyncReads();
    useAppStore.getState().reset();
    vi.mocked(readGroup).mockResolvedValue(undefined);
    vi.mocked(rpc).mockImplementation(async (name: unknown) => {
      if (name === "list_open_assignment_rooms") return [];
      throw new Error(`unexpected rpc ${String(name)}`);
    });
  });

  it("publishes open rooms under their group key", async () => {
    useAppStore.setState({ me: ME, groups: { g1: memberSnapshot("g1", 2) } });
    vi.mocked(rpc).mockResolvedValueOnce([openRoom()]);

    await loadGroup("g1");

    await vi.waitFor(() => {
      expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]);
      expect(useAppStore.getState().reads[openRoomsReadKey("g1")]).toEqual({
        status: "ready",
      });
    });
  });

  it("rejects with the projection failure while the open-rooms read succeeds", async () => {
    vi.mocked(readGroup).mockRejectedValueOnce(new RequestError("unauthenticated"));

    await expect(loadGroup("g1")).rejects.toMatchObject({ code: "unauthenticated" });
    await vi.waitFor(() => {
      expect(useAppStore.getState().reads[openRoomsReadKey("g1")]).toEqual({
        status: "ready",
      });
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
    useAppStore.setState({ me: ME, groups: { g1: invited } });

    await loadGroup("g1");
    await loadOpenRooms("g1");
    expect(rpc).not.toHaveBeenCalledWith(
      "list_open_assignment_rooms",
      expect.anything(),
      expect.anything(),
    );

    useAppStore.setState({ groups: { g1: dm } });
    await loadGroup("g1");
    await vi.waitFor(() => {
      expect(rpc).toHaveBeenCalledWith(
        "list_open_assignment_rooms",
        { p_group_id: "g1" },
        expect.any(Function),
      );
    });
  });

  it("issues the open-rooms read for an accepted member's group", async () => {
    useAppStore.setState({ me: ME, groups: { g1: memberSnapshot("g1", 2) } });

    await loadGroup("g1");

    await vi.waitFor(() => {
      expect(rpc).toHaveBeenCalledWith(
        "list_open_assignment_rooms",
        { p_group_id: "g1" },
        expect.any(Function),
      );
    });
  });

  it("drops a stale rooms read superseded by a newer generation", async () => {
    useAppStore.setState({ me: ME, groups: { g1: memberSnapshot("g1", 2) } });
    const staleRooms = Promise.withResolvers<OpenRoom[]>();
    const freshRooms = Promise.withResolvers<OpenRoom[]>();
    vi.mocked(rpc)
      .mockReturnValueOnce(staleRooms.promise)
      .mockReturnValueOnce(freshRooms.promise);

    const stale = loadOpenRooms("g1");
    clientState.authGeneration = 1;
    invalidateSyncReads();
    const fresh = loadGroup("g1");

    freshRooms.resolve([openRoom()]);
    await fresh;
    await vi.waitFor(() => {
      expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]);
    });

    staleRooms.resolve([{ ...openRoom(), id: "00000000-0000-4000-8000-000000000010" }]);
    await stale;
    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]);
  });
});

describe("loadOpenRooms", () => {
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

    await loadOpenRooms("g1");

    expect(rpc).toHaveBeenCalledWith(
      "list_open_assignment_rooms",
      { p_group_id: "g1" },
      expect.any(Function),
    );
    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]);
    expect(useAppStore.getState().reads[openRoomsReadKey("g1")]).toEqual({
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
    await loadOpenRooms("g1");
    expect(rpc).toHaveBeenCalledWith(
      "list_open_assignment_rooms",
      { p_group_id: "g1" },
      expect.any(Function),
    );

    useAppStore.setState({ groups: { g1: invited } });
    vi.mocked(rpc).mockClear();
    await loadOpenRooms("g1");
    expect(rpc).not.toHaveBeenCalled();
    expect(useAppStore.getState().reads[openRoomsReadKey("g1")]).toEqual({
      status: "ready",
    });
  });

  it("shares one in-flight read among concurrent callers", async () => {
    const pending = Promise.withResolvers<OpenRoom[]>();
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_open_assignment_rooms" ? pending.promise : snapshot("g1", 2),
    );

    const first = loadOpenRooms("g1");
    const second = loadOpenRooms("g1");
    expect(second).toBe(first);
    expect(rpc).toHaveBeenCalledTimes(1);

    pending.resolve([openRoom()]);
    await Promise.all([first, second]);
    expect(rpc).toHaveBeenCalledTimes(1);

    await loadOpenRooms("g1");
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("resolves with the failure recorded in the read state", async () => {
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));

    await expect(loadOpenRooms("g1")).resolves.toBeUndefined();

    expect(useAppStore.getState().reads[openRoomsReadKey("g1")]).toEqual({
      status: "error",
      code: "network",
    });
  });
});

describe("loadHostedRooms", () => {
  function hosted(ownedItemCount: number): RoomSummary {
    return {
      id: "00000000-0000-4000-8000-000000000009",
      groupId: null,
      status: "open",
      revision: ownedItemCount + 1,
      locked: false,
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
    const first = Promise.withResolvers<RoomSummary[]>();
    const second = Promise.withResolvers<RoomSummary[]>();
    vi.mocked(rpc)
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(second.promise as never);

    const initial = loadHostedRooms();
    const followUp = loadHostedRooms();
    expect(loadHostedRooms()).toBe(followUp);
    expect(rpc).toHaveBeenCalledTimes(1);

    first.resolve([hosted(0)]);
    await initial;
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    second.resolve([hosted(1)]);
    await followUp;

    expect(useAppStore.getState().hostedAssignmentRooms).toEqual([hosted(1)]);
  });

  it("drops a queued follow-up after sign-out", async () => {
    const first = Promise.withResolvers<RoomSummary[]>();
    vi.mocked(rpc).mockReturnValueOnce(first.promise as never);

    loadHostedRooms();
    const followUp = loadHostedRooms();
    clientState.authGeneration += 1;
    first.resolve([hosted(0)]);
    await followUp;

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().hostedAssignmentRooms).toEqual([]);
  });
});

describe("loadMyOpenRooms", () => {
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

    await loadMyOpenRooms();

    expect(rpc).toHaveBeenCalledWith(
      "list_my_open_assignment_rooms",
      {},
      expect.any(Function),
    );
    expect(useAppStore.getState().openAssignmentRoomsByGroupId).toEqual({
      g1: [openRoom()],
      g2: [{ ...openRoom(), id: "00000000-0000-4000-8000-000000000010", groupId: "g2" }],
    });
    expect(useAppStore.getState().reads[MY_OPEN_ROOMS_READ_KEY]).toEqual({
      status: "ready",
    });
  });

  it("coalesces refreshes during a read into one follow-up", async () => {
    useAppStore.setState({ me: ME, groups: { g1: memberSnapshot("g1", 2) } });
    const first = Promise.withResolvers<OpenRoom[]>();
    const second = Promise.withResolvers<OpenRoom[]>();
    vi.mocked(rpc)
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(second.promise as never);

    const initial = loadMyOpenRooms();
    const followUp = loadMyOpenRooms();
    expect(loadMyOpenRooms()).toBe(followUp);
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
    const aggregate = Promise.withResolvers<OpenRoom[]>();
    const perGroup = Promise.withResolvers<OpenRoom[]>();
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "list_my_open_assignment_rooms" ? aggregate.promise : perGroup.promise,
    );

    const aggregateRead = loadMyOpenRooms();
    const groupRead = loadOpenRooms("g1");
    perGroup.resolve([openRoom()]);
    await groupRead;
    aggregate.resolve([]);
    await aggregateRead;

    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]);
    expect(useAppStore.getState().reads[MY_OPEN_ROOMS_READ_KEY]).toEqual({
      status: "ready",
    });
  });

  it("drops a queued follow-up after sign-out", async () => {
    const first = Promise.withResolvers<OpenRoom[]>();
    vi.mocked(rpc).mockReturnValueOnce(first.promise as never);

    loadMyOpenRooms();
    const followUp = loadMyOpenRooms();
    clientState.authGeneration += 1;
    first.resolve([openRoom()]);
    await followUp;

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().openAssignmentRoomsByGroupId).toEqual({});
  });

  it("resolves with the failure recorded in the read state", async () => {
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));

    await expect(loadMyOpenRooms()).resolves.toBeUndefined();

    expect(useAppStore.getState().reads[MY_OPEN_ROOMS_READ_KEY]).toEqual({
      status: "error",
      code: "network",
    });
  });
});

describe("loadCharges", () => {
  const ACCOUNT = {} as UnlockedAccount;
  const CHARGE: Charge = {
    id: "vc-1",
    userId: ME.id,
    locked: false,
    amountCents: 2500,
    description: "Ingresso",
    status: "received",
    createdAt: "2026-09-01T12:00:00.000Z",
    confirmedAt: "2026-09-01T12:05:00.000Z",
  };
  const PAGE: ChargePage = {
    charges: [CHARGE],
    nextCursor: null,
    complete: true,
    total: 2500,
    receivedCount: 1,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    clientState.authGeneration = 0;
    invalidateSyncReads();
    useAppStore.getState().reset();
    vi.mocked(vendorAccount).mockResolvedValue(ACCOUNT);
  });

  it("replaces the history with the first page and today's total", async () => {
    vi.mocked(rpc).mockResolvedValueOnce({});
    vi.mocked(openChargePage).mockResolvedValueOnce(PAGE);
    vi.mocked(loadReceivedTodayCents).mockResolvedValueOnce(2500);

    await loadCharges();

    expect(useAppStore.getState()).toMatchObject({
      vendorCharges: [CHARGE],
      chargeSummary: { complete: true, total: 2500, receivedCount: 1, receivedTodayCents: 2500 },
    });
  });

  it("shows the total as unavailable when a charge of the day is locked here", async () => {
    vi.mocked(rpc).mockResolvedValueOnce({});
    vi.mocked(openChargePage).mockResolvedValueOnce(PAGE);
    vi.mocked(loadReceivedTodayCents).mockResolvedValueOnce(null);

    await loadCharges();

    expect(useAppStore.getState().chargeSummary).toMatchObject({ receivedTodayCents: null });
  });

  it("keeps the stored history when the read fails on the network", async () => {
    useAppStore.getState().applyChargePage(PAGE, true);
    useAppStore.getState().setReceivedTodayCents(2500);
    const { vendorCharges, chargeSummary } = useAppStore.getState();
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));

    await expect(loadCharges()).rejects.toMatchObject({ code: "network" });

    expect(useAppStore.getState().vendorCharges).toBe(vendorCharges);
    expect(useAppStore.getState().chargeSummary).toBe(chargeSummary);
  });

  it("clears the stored history and rethrows on any other failure", async () => {
    useAppStore.getState().applyChargePage(PAGE, true);
    useAppStore.getState().setReceivedTodayCents(2500);
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("invalid_payload"));

    await expect(loadCharges()).rejects.toMatchObject({ code: "invalid_payload" });

    expect(useAppStore.getState().vendorCharges).toEqual([]);
    expect(useAppStore.getState().chargeSummary).toEqual(useAppStore.getInitialState().chargeSummary);
  });
});
