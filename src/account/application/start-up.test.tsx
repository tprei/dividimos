import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenAssignmentRoom } from "@/rooms/domain/room";
import type { ChatMessage } from "@/groups/domain/message";
import type { GroupLedgerMetadata, GroupSnapshot, LedgerBootstrap } from "@/groups/domain/group";
import { useAppStore } from "@/store/app-store";
import { groupReadKey, MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY } from "@/store/read-keys";
import { selectMoneyRead } from "@/groups/application/money-read";
import { conversationState } from "@/conversations/domain/conversation-state";
import { type OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import { LedgerError } from "@/shared/kernel/request-error";
import { rpc } from "@/shared/backend/rpc";
import { advanceBlockListEpoch, attachVisibilityRefresh, catchUpBootstrap, runBootstrap } from "./start-up";
import type * as LoadRoomsModule from "@/rooms/application/load-rooms";
import { refreshMyOpenAssignmentRooms } from "@/rooms/application/load-rooms";
import { readUserBlocks } from "@/people/infrastructure/block-rpc";
import { loadConversation } from "@/conversations/application/load-conversation";
import type * as PortfolioSyncModule from "@/conversations/application/load-all-groups";
import { portfolioRequestMark, syncVisibleLedgers } from "@/conversations/application/load-all-groups";
import { beginRead, trackedRead } from "@/store/read-status";
import { openGroupProfileWire } from "@/groups/application/group-profile";
import type * as SealedGroupProfileModule from "@/groups/application/group-profile";

const authState = vi.hoisted(() => ({ generation: 0 }));
vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
}));
vi.mock("@/shared/backend/session", () => ({
  getAuthGeneration: () => authState.generation,
  advanceAuthGeneration: () => {
    authState.generation += 1;
    return authState.generation;
  },
  onAuthGenerationChange: () => () => {},
}));
vi.mock("@/rooms/application/load-rooms", async () => ({
  ...(await vi.importActual<object>("@/rooms/application/load-rooms")),
  refreshHostedAssignmentRooms: vi.fn(async () => {}),
  refreshMyOpenAssignmentRooms: vi.fn(),
}));
vi.mock("@/people/infrastructure/block-rpc", async () => ({
  ...(await vi.importActual<object>("@/people/infrastructure/block-rpc")),
  readUserBlocks: vi.fn(async () => []),
}));
vi.mock("@/conversations/application/load-conversation", async () => ({
  ...(await vi.importActual<object>("@/conversations/application/load-conversation")),
  loadConversation: vi.fn(async () => {}),
}));
vi.mock("@/conversations/application/load-all-groups", async (importOriginal) => ({
  ...(await importOriginal<typeof PortfolioSyncModule>()),
  syncVisibleLedgers: vi.fn(async () => {}),
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: vi.fn(),
  epochKey: vi.fn(async () => null),
  requestKeyringSync: vi.fn(),
}));
vi.mock("@/ledger/application/load-ledger", () => ({
  syncGroupLedger: vi.fn(),
  loadContentVersions: vi.fn(),
  loadExpenseHistory: vi.fn(),
  resolveAuthorKeys: vi.fn(async () => new Map()),
}));
vi.mock("@/groups/application/group-profile", async (importOriginal) => ({
  ...(await importOriginal<typeof SealedGroupProfileModule>()),
  openGroupProfileWire: vi.fn(),
}));
vi.mock("@/rooms/application/open-room-summary", () => ({ openListedRoomSummary: (room: unknown) => Promise.resolve(room) }));

const actualRefresh = await vi.importActual<typeof LoadRoomsModule>("@/rooms/application/load-rooms");

beforeEach(() => {
  vi.mocked(openGroupProfileWire).mockResolvedValue({ v: 1, name: "Viagem", avatar: { kind: "initials" } });
});

const rpcMock = vi.mocked(rpc);
const bootstrapResponse: LedgerBootstrap = {
  me: {
    id: "user-1",
    handle: "user1",
    name: "User One",
    avatarUrl: null,
    isBot: false,
    email: "user1@example.com",
    onboarded: true,
    notificationPreferences: {
      expenses: true,
      settlements: true,
      nudges: true,
    },
  },
  groups: [],
  serverTime: "2026-09-26T12:00:00.000Z",
};

function groupMetadata(id: string): GroupLedgerMetadata {
  return {
    group: {
      id,
      kind: "group",
      creatorId: bootstrapResponse.me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [
      {
        groupId: id,
        userId: bootstrapResponse.me.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: "2026-01-01T00:00:00.000Z",
        user: bootstrapResponse.me,
      },
    ],
    lastEventId: 1,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00.000Z",
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: { epoch: 1, revision: 1, ct: "\\x0102" },
  };
}

function openedGroupMetadata(id: string): OpenedGroupMetadata {
  return {
    group: {
      id,
      kind: "group",
      name: "Viagem",
      creatorId: bootstrapResponse.me.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [
      {
        groupId: id,
        userId: bootstrapResponse.me.id,
        status: "accepted",
        invitedBy: null,
        acceptedAt: "2026-01-01T00:00:00.000Z",
        user: bootstrapResponse.me,
      },
    ],
    lastEventId: 1,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00.000Z",
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    overview: { avatar: { kind: "initials" } },
  };
}

function acceptedGroupLedger(): LedgerBootstrap {
  return { ...bootstrapResponse, groups: [groupMetadata("g1")] };
}

function publishReady(snapshot: GroupSnapshot): void {
  useAppStore.getState().applyLedgerProjection({
    snapshot,
    status: { kind: "ready", lastSeq: 0 },
    health: {},
  });
}

function setVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
}

function becomeVisible(): void {
  setVisibility("visible");
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("attachVisibilityRefresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.generation = 0;
    useAppStore.setState({ lastBootstrapAt: null });
  });

  it("hands a failed refresh to the caller instead of leaking the rejection", async () => {
    const failure = new LedgerError("invalid_wire");
    rpcMock.mockRejectedValue(failure);
    const onError = vi.fn();

    const stop = attachVisibilityRefresh(onError);
    becomeVisible();
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(failure));

    stop();
  });

  it("stops refreshing once detached", () => {
    rpcMock.mockRejectedValue(new LedgerError("invalid_wire"));

    attachVisibilityRefresh(vi.fn())();
    becomeVisible();

    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe("catchUpBootstrap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.generation = 0;
    useAppStore.setState({ lastBootstrapAt: null });
  });

  it("starts one bootstrap read when none is already in flight", async () => {
    rpcMock.mockResolvedValueOnce(bootstrapResponse as never);

    await catchUpBootstrap();

    expect(rpcMock).toHaveBeenCalledExactlyOnceWith(
      "bootstrap_ledger",
      { p_chat_version: 1 },
      expect.any(Function),
    );
  });

  it("queues one fresh read for a membership broadcast during a bootstrap", async () => {
    const first = Promise.withResolvers<LedgerBootstrap>();
    const followUp = Promise.withResolvers<LedgerBootstrap>();
    rpcMock
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(followUp.promise as never);

    const initialRead = runBootstrap();
    const firstCatchUp = catchUpBootstrap();
    const concurrentCatchUp = catchUpBootstrap();

    expect(firstCatchUp).toBe(concurrentCatchUp);
    expect(rpcMock).toHaveBeenCalledTimes(1);

    first.resolve(bootstrapResponse);
    await vi.waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(2));
    followUp.resolve(bootstrapResponse);
    await Promise.all([initialRead, firstCatchUp]);

    expect(rpcMock).toHaveBeenCalledTimes(2);
  });

  it("starts another read when called while the follow-up read is running", async () => {
    const initialRead = Promise.withResolvers<LedgerBootstrap>();
    const followUpRead = Promise.withResolvers<LedgerBootstrap>();
    rpcMock
      .mockReturnValueOnce(initialRead.promise as never)
      .mockReturnValueOnce(followUpRead.promise as never)
      .mockResolvedValueOnce(bootstrapResponse as never);

    void runBootstrap();
    const queued = catchUpBootstrap();
    initialRead.resolve(bootstrapResponse);
    await vi.waitFor(() => expect(rpcMock).toHaveBeenCalledTimes(2));

    const late = catchUpBootstrap();
    expect(late).not.toBe(queued);

    followUpRead.resolve(bootstrapResponse);
    await Promise.all([queued, late]);

    expect(rpcMock).toHaveBeenCalledTimes(3);
  });

  it("does not start a queued read after the auth generation changes", async () => {
    const first = Promise.withResolvers<LedgerBootstrap>();
    rpcMock.mockReturnValueOnce(first.promise as never);

    const initialRead = runBootstrap();
    const catchUp = catchUpBootstrap();
    authState.generation += 1;
    first.resolve(bootstrapResponse);
    await Promise.all([initialRead, catchUp]);

    expect(rpcMock).toHaveBeenCalledTimes(1);
  });
});

describe("runBootstrap and the block list", () => {
  it("never lets a bootstrap that started before a block overwrite the acknowledged list", async () => {
    useAppStore.getState().reset();
    const blocked = { id: "u-x", handle: "x", name: "X", avatarUrl: null, isBot: false };
    const overview = Promise.withResolvers<unknown>();
    const staleList = Promise.withResolvers<unknown>();
    rpcMock.mockReturnValueOnce(overview.promise as never);
    vi.mocked(readUserBlocks).mockReturnValueOnce(staleList.promise as never);

    const stale = runBootstrap();
    advanceBlockListEpoch();
    useAppStore.getState().applyUserBlocks([blocked]);
    overview.resolve({
      me: {
        id: "u-me",
        handle: "me",
        name: "Me",
        avatarUrl: null,
        isBot: false,
        email: "me@example.com",
        onboarded: true,
        notificationPreferences: { expenses: true, settlements: true, nudges: true },
      },
      groups: [],
      serverTime: "2026-09-27T10:00:00.000Z",
    });
    staleList.resolve([]);
    await stale;

    expect(useAppStore.getState().blockedUsers).toEqual([blocked]);
  });

  it("commits the overview and keeps the cached list when the block list read fails", async () => {
    useAppStore.getState().reset();
    const blocked = { id: "u-x", handle: "x", name: "X", avatarUrl: null, isBot: false };
    useAppStore.getState().applyUserBlocks([blocked]);
    rpcMock.mockResolvedValueOnce(bootstrapResponse as never);
    vi.mocked(readUserBlocks).mockRejectedValueOnce(new LedgerError("unknown"));

    await runBootstrap();

    expect(useAppStore.getState().me?.id).toBe(bootstrapResponse.me.id);
    expect(useAppStore.getState().bootstrapStatus).toBe("ready");
    expect(useAppStore.getState().blockedUsers).toEqual([blocked]);
  });

  it("reloads a loaded conversation that an unblock found during bootstrap cleared", async () => {
    useAppStore.getState().reset();
    const blocked = { id: "u-x", handle: "x", name: "X", avatarUrl: null, isBot: false };
    const message: ChatMessage = {
      id: "m-1",
      clientId: "c-1",
      groupId: "dm-x",
      senderId: blocked.id,
      content: "Oi",
      erased: false,
      createdAt: "2026-09-27T09:00:00.000Z",
      sender: blocked,
    };
    useAppStore.setState({
      blockedUsers: [blocked],
      conversations: {
        "dm-x": conversationState({
          messages: [message],
          reconcile: { status: "ready", readableThroughMessageId: "m-1" },
        }),
      },
    });
    rpcMock.mockResolvedValueOnce({ ...bootstrapResponse, groups: [groupMetadata("dm-x")] } as never);
    vi.mocked(readUserBlocks).mockResolvedValueOnce([] as never);

    await runBootstrap();

    expect(useAppStore.getState().conversations["dm-x"]?.messages).toEqual([]);
    expect(loadConversation).toHaveBeenCalledWith("dm-x");
  });
});

describe("runBootstrap and the ledger", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rpcMock.mockReset();
    authState.generation = 0;
    actualRefresh.invalidateSyncReads();
    useAppStore.getState().reset();
  });

  it("applies the bootstrap_ledger response and schedules the visible-ledger sync", async () => {
    rpcMock.mockResolvedValueOnce(acceptedGroupLedger() as never);

    await runBootstrap();

    expect(rpcMock).toHaveBeenCalledExactlyOnceWith(
      "bootstrap_ledger",
      { p_chat_version: 1 },
      expect.any(Function),
    );
    expect(useAppStore.getState().bootstrapStatus).toBe("ready");
    expect(useAppStore.getState().groups.g1?.group.id).toBe("g1");
    expect(syncVisibleLedgers).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("lets a portfolio read sent after an unchanged bootstrap answer for it, and forces one after a change", async () => {
    rpcMock.mockResolvedValueOnce(acceptedGroupLedger() as never);
    await runBootstrap();
    rpcMock.mockResolvedValueOnce(acceptedGroupLedger() as never);
    await runBootstrap();
    expect(syncVisibleLedgers).toHaveBeenLastCalledWith(portfolioRequestMark());

    rpcMock.mockResolvedValueOnce({ ...bootstrapResponse, groups: [{ ...groupMetadata("g1"), unreadCount: 4 }] } as never);
    await runBootstrap();
    expect(syncVisibleLedgers).toHaveBeenLastCalledWith(null);
  });

  it("stores a live last message the viewer cannot open as locked", async () => {
    rpcMock.mockResolvedValueOnce({
      ...bootstrapResponse,
      groups: [{
        ...groupMetadata("g1"),
        lastMessage: {
          id: "m1",
          clientId: "c1",
          groupId: "g1",
          senderId: "user-1",
          createdAt: "2026-01-02T00:00:00.000000Z",
          sender: null,
          erased: false,
          epoch: 1,
          senderGeneration: 1,
          ct: "\\x00",
          commitment: "\\x00",
          signature: "\\x00",
        },
      }],
    } as never);

    await runBootstrap();

    expect(useAppStore.getState().groups.g1?.lastMessage).toMatchObject({
      id: "m1", erased: false, status: "locked", content: null,
    });
  });

  it("stores a tombstone last message as erased with no content", async () => {
    rpcMock.mockResolvedValueOnce({
      ...bootstrapResponse,
      groups: [{
        ...groupMetadata("g1"),
        lastMessage: {
          id: "m1",
          clientId: "c1",
          groupId: "g1",
          senderId: "user-1",
          createdAt: "2026-01-02T00:00:00.000000Z",
          sender: null,
          erased: true,
          epoch: null,
          senderGeneration: null,
          ct: null,
          commitment: null,
          signature: null,
        },
      }],
    } as never);

    await runBootstrap();

    expect(useAppStore.getState().groups.g1?.lastMessage).toMatchObject({
      id: "m1", erased: true, content: null, evidence: null,
    });
  });

  it("fences a group the bootstrap drops so its held read never publishes", async () => {
    useAppStore.getState().applyLedgerMetadata([openedGroupMetadata("g1")]);
    const seeded = useAppStore.getState().groups.g1!;
    const key = groupReadKey("g1");
    const held = Promise.withResolvers<GroupSnapshot>();
    const publish = vi.fn(publishReady);
    const read = trackedRead(key, beginRead(key), () => held.promise, publish);
    rpcMock.mockResolvedValueOnce(bootstrapResponse as never);

    await runBootstrap();
    held.resolve(seeded);

    await expect(read).resolves.toBeNull();
    expect(publish).not.toHaveBeenCalled();
    expect(useAppStore.getState().groups.g1).toBeUndefined();
    expect(useAppStore.getState().groupOrder).not.toContain("g1");
  });

  it("keeps a group added during the request and lets its held read publish", async () => {
    const bootstrap = Promise.withResolvers<LedgerBootstrap>();
    rpcMock.mockReturnValueOnce(bootstrap.promise as never);
    const done = runBootstrap();
    useAppStore.getState().applyLedgerMetadata([openedGroupMetadata("h1")]);
    const seeded = useAppStore.getState().groups.h1!;
    const key = groupReadKey("h1");
    const held = Promise.withResolvers<GroupSnapshot>();
    const publish = vi.fn(publishReady);
    const read = trackedRead(key, beginRead(key), () => held.promise, publish);

    bootstrap.resolve(bootstrapResponse);
    await done;
    held.resolve(seeded);

    await expect(read).resolves.toBe(seeded);
    expect(publish).toHaveBeenCalledWith(seeded);
    expect(useAppStore.getState().groups.h1?.group.id).toBe("h1");
    expect(useAppStore.getState().groupOrder).toContain("h1");
  });

  it("keeps ready money through a failed bootstrap and syncs the visible ledgers once the retry succeeds", async () => {
    useAppStore.getState().applyLedgerMetadata([openedGroupMetadata("g1")]);
    publishReady(useAppStore.getState().groups.g1!);
    rpcMock.mockRejectedValueOnce(new LedgerError("network"));

    await expect(runBootstrap()).rejects.toBeInstanceOf(LedgerError);
    expect(useAppStore.getState().bootstrapStatus).toBe("error");
    expect(selectMoneyRead(useAppStore.getState(), "g1")).toBe("ready");
    expect(syncVisibleLedgers).not.toHaveBeenCalled();

    rpcMock.mockResolvedValueOnce(acceptedGroupLedger() as never);
    await runBootstrap();

    expect(useAppStore.getState().bootstrapStatus).toBe("ready");
    expect(selectMoneyRead(useAppStore.getState(), "g1")).toBe("ready");
    expect(syncVisibleLedgers).toHaveBeenCalledTimes(1);
  });

  it("resolves a failed read its session outlived without recording the error", async () => {
    rpcMock.mockRejectedValueOnce(new LedgerError("unauthenticated"));

    const read = runBootstrap();
    authState.generation += 1;

    await expect(read).resolves.toBeUndefined();
    expect(useAppStore.getState().bootstrapStatus).not.toBe("error");
  });

  it("leaves a read the page abandoned unreported and runs it again once the page is visible", async () => {
    setVisibility("hidden");
    rpcMock.mockRejectedValueOnce(new LedgerError("network", { abandoned: true }));

    await expect(runBootstrap()).resolves.toBeUndefined();
    expect(useAppStore.getState().bootstrapStatus).toBe("loading");

    useAppStore.setState({ lastBootstrapAt: new Date().toISOString() });
    rpcMock.mockResolvedValueOnce(acceptedGroupLedger() as never);
    const onError = vi.fn();
    const stop = attachVisibilityRefresh(onError);
    becomeVisible();
    await vi.waitFor(() => expect(useAppStore.getState().bootstrapStatus).toBe("ready"));
    stop();

    expect(onError).not.toHaveBeenCalled();
  });

  it("runs a read again when its abandoned failure settles after the page is visible again", async () => {
    setVisibility("visible");
    rpcMock.mockRejectedValueOnce(new LedgerError("network", { abandoned: true }));
    rpcMock.mockResolvedValueOnce(acceptedGroupLedger() as never);

    await expect(runBootstrap()).resolves.toBeUndefined();

    await vi.waitFor(() => expect(useAppStore.getState().bootstrapStatus).toBe("ready"));
  });

  it("names the group from its opened profile", async () => {
    vi.mocked(openGroupProfileWire).mockResolvedValueOnce({ v: 1, name: "Férias", avatar: { kind: "initials" } });
    rpcMock.mockResolvedValueOnce(acceptedGroupLedger() as never);

    await runBootstrap();

    expect(useAppStore.getState().groups.g1?.group.name).toBe("Férias");
  });

  it.each(["group_locked", "invalid_payload"] as const)(
    "falls back to a neutral name when the profile does not open (%s)",
    async (code) => {
      vi.mocked(openGroupProfileWire).mockRejectedValueOnce(new LedgerError(code));
      rpcMock.mockResolvedValueOnce(acceptedGroupLedger() as never);

      await runBootstrap();

      expect(useAppStore.getState().bootstrapStatus).toBe("ready");
      expect(useAppStore.getState().groups.g1?.group.name).toBe("Grupo");
    },
  );
});

describe("runBootstrap and the open rooms list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.generation = 0;
    actualRefresh.invalidateSyncReads();
    vi
      .mocked(refreshMyOpenAssignmentRooms)
      .mockImplementation(actualRefresh.refreshMyOpenAssignmentRooms);
    useAppStore.getState().reset();
  });

  function openRoom(): OpenAssignmentRoom {
    return {
      id: "room-1",
      groupId: "g1",
      status: "open",
      revision: 1,
      locked: false,
      title: "Almoço",
      occurredOn: "2026-09-26",
      totalCents: 100,
      host: { id: "user-2", handle: "bob", name: "Bob", avatarUrl: null, isBot: false },
      createdAt: "2026-09-26T11:00:00.000Z",
      itemCount: 2,
      ownedItemCount: 0,
      claimers: [],
      expenseId: null,
      joined: false,
    };
  }

  it("publishes bootstrap while the rooms read is still pending, then the rooms land", async () => {
    const overview = Promise.withResolvers<unknown>();
    const rooms = Promise.withResolvers<OpenAssignmentRoom[]>();
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "bootstrap_ledger" ? overview.promise : rooms.promise,
    );

    const done = runBootstrap();
    overview.resolve(acceptedGroupLedger());
    await done;

    expect(useAppStore.getState().bootstrapStatus).toBe("ready");
    expect(useAppStore.getState().groups.g1?.group.id).toBe("g1");
    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toBeUndefined();

    rooms.resolve([openRoom()]);
    await vi.waitFor(() =>
      expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]),
    );
  });

  it("keeps rooms that landed before the groups they belong to", async () => {
    const overview = Promise.withResolvers<unknown>();
    vi.mocked(rpc).mockImplementation(async (name: unknown) =>
      name === "bootstrap_ledger" ? overview.promise : [openRoom()],
    );

    const done = runBootstrap();
    await vi.waitFor(() =>
      expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]),
    );
    expect(useAppStore.getState().groups.g1).toBeUndefined();

    overview.resolve(acceptedGroupLedger());
    await done;

    expect(useAppStore.getState().groups.g1?.group.id).toBe("g1");
    expect(useAppStore.getState().openAssignmentRoomsByGroupId.g1).toEqual([openRoom()]);
  });

  it("records a rooms failure without failing bootstrap", async () => {
    vi.mocked(rpc).mockImplementation(async (name: unknown) => {
      if (name === "bootstrap_ledger") return acceptedGroupLedger();
      throw new LedgerError("network");
    });

    await expect(runBootstrap()).resolves.toBeUndefined();

    expect(useAppStore.getState().bootstrapStatus).toBe("ready");
    expect(useAppStore.getState().groups.g1?.group.id).toBe("g1");
    expect(useAppStore.getState().reads[MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY]).toEqual({
      status: "error",
      code: "network",
    });
    expect(useAppStore.getState().openAssignmentRoomsByGroupId).toEqual({});
  });
});
