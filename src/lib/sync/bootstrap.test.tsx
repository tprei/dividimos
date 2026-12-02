import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenAssignmentRoom } from "@/types/assignment-room";
import type { GroupLedgerMetadata, GroupSnapshot, LedgerBootstrap } from "@/types/ledger";
import { groupReadKey, MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY, useAppStore } from "@/stores/app-store";
import { selectMoneyRead } from "@/stores/app-selectors";
import { LedgerError } from "./errors";
import { rpc } from "./client";
import { advanceBlockListEpoch, attachVisibilityRefresh, catchUpBootstrap, runBootstrap } from "./bootstrap";
import type * as RefreshModule from "./refresh";
import { readUserBlocks, refreshMyOpenAssignmentRooms } from "./refresh";
import type * as EncryptedLedgerRefreshModule from "./encrypted-ledger-refresh";
import { syncVisibleLedgers } from "./encrypted-ledger-refresh";
import { beginRead, trackedRead } from "./read-attempt";

const authState = vi.hoisted(() => ({ generation: 0 }));
vi.mock("./client", () => ({
  rpc: vi.fn(),
  getAuthGeneration: () => authState.generation,
  advanceAuthGeneration: () => {
    authState.generation += 1;
    return authState.generation;
  },
  onAuthGenerationChange: () => () => {},
}));
vi.mock("./refresh", async () => ({
  ...(await vi.importActual<typeof RefreshModule>("./refresh")),
  refreshHostedAssignmentRooms: vi.fn(async () => {}),
  readUserBlocks: vi.fn(async () => []),
  refreshMyOpenAssignmentRooms: vi.fn(),
}));
vi.mock("./encrypted-ledger-refresh", async (importOriginal) => ({
  ...(await importOriginal<typeof EncryptedLedgerRefreshModule>()),
  syncVisibleLedgers: vi.fn(async () => {}),
}));
vi.mock("./keys", () => ({ currentEpochKey: vi.fn(), requestKeyringSync: vi.fn() }));
vi.mock("./ledger-read", () => ({
  syncGroupLedger: vi.fn(),
  loadContentVersions: vi.fn(),
  loadExpenseHistory: vi.fn(),
}));

const actualRefresh = await vi.importActual<typeof RefreshModule>("./refresh");

const rpcMock = vi.mocked(rpc);
const bootstrapResponse: LedgerBootstrap = {
  me: {
    id: "user-1",
    handle: "user1",
    name: "User One",
    avatarUrl: null,
    isBot: false,
    email: "user1@example.com",
    pixKeyType: null,
    pixKeyHint: null,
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
    avatar: { kind: "initials" },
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

function becomeVisible(): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => "visible",
  });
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
      {},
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
        pixKeyType: null,
        pixKeyHint: null,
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

    expect(rpcMock).toHaveBeenCalledExactlyOnceWith("bootstrap_ledger", {}, expect.any(Function));
    expect(useAppStore.getState().bootstrapStatus).toBe("ready");
    expect(useAppStore.getState().groups.g1?.group.id).toBe("g1");
    expect(syncVisibleLedgers).toHaveBeenCalledTimes(1);
  });

  it("fences a group the bootstrap drops so its held read never publishes", async () => {
    useAppStore.getState().applyLedgerMetadata([groupMetadata("g1")]);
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
    useAppStore.getState().applyLedgerMetadata([groupMetadata("h1")]);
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
    useAppStore.getState().applyLedgerMetadata([groupMetadata("g1")]);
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
