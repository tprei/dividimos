import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHAT_CT_MIN_BYTES } from "@/groups/infrastructure/message-format";
import type { SealedChatLive, SealedChatTombstone } from "@/groups/infrastructure/message-wire";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Database } from "@/shared/backend/database";
import type { ChatMessage } from "@/groups/domain/message";
import type { GroupSnapshot, GroupMember } from "@/groups/domain/group";
import { metadataOfSnapshot } from "@/groups/domain/group-snapshot";
import type { Me } from "@/people/domain/person";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import { catchUpStartUp } from "./start-up";
import type * as BootstrapModule from "./start-up";
import { invalidateChatCatchUp, catchUpChat } from "@/conversations/application/catch-up-chat";
import { getSupabase, rpc } from "@/shared/backend/rpc";
import { catchUpGroup, loadAllGroups } from "@/conversations/application/load-all-groups";
import { openChatRows, type ChatViewRow } from "@/groups/application/open-messages";
import { parseMembershipPayload, shouldRefreshGroup } from "./live-broadcasts";
import { startLiveUpdates } from "./live-updates";
import { subscribeDeviceApproval } from "@/keys/application/watch-device-approvals";
import {
  subscribeChat,
  watchConversationList,
  handleUserChatBroadcast,
  mergeChatBroadcast,
} from "@/conversations/application/live-chat";
import { loadGroup } from "@/groups/application/load-group";
import { loadMyOpenRooms } from "@/rooms/application/load-rooms";
import type * as EncryptedLedgerRefreshModule from "@/groups/application/read-group";
import { loadLockedGroups } from "@/conversations/application/load-locked-groups";
import type * as SealedRoomSummaryModule from "@/rooms/application/open-room-summary";
import { openListedRoomSummary } from "@/rooms/application/open-room-summary";
import type { SealedRoomSummary, RoomSummary } from "@/rooms/domain/room";
import { currentSession, startNewSession } from "@/shared/backend/session";
vi.mock("@/conversations/application/load-locked-groups", async (importOriginal) => ({
  ...(await importOriginal<typeof EncryptedLedgerRefreshModule>()),
  loadLockedGroups: vi.fn(async () => {}),
}));
vi.mock("@/groups/application/load-group", async (importOriginal) => ({
  ...(await importOriginal<typeof EncryptedLedgerRefreshModule>()),
  loadGroup: vi.fn(async () => {}),
}));
vi.mock("@/conversations/application/load-all-groups", () => ({
  allGroupsRequestMark: vi.fn(() => 0),
  loadVisibleGroups: vi.fn(async () => {}),
  loadAllGroups: vi.fn(async () => {}),
  catchUpGroup: vi.fn(async () => {}),
}));
const sealedRoomSummaries = vi.hoisted(() => ({
  open: async (wire: SealedRoomSummary): Promise<RoomSummary> => ({
    locked: false,
    id: wire.id,
    groupId: wire.groupId,
    status: wire.status,
    revision: wire.revision,
    host: wire.host,
    createdAt: wire.createdAt,
    itemCount: wire.itemCount,
    ownedItemCount: wire.ownedItemCount,
    expenseId: wire.expenseId,
    title: "Bar do Zé",
    occurredOn: "2026-09-25",
    totalCents: 18260,
    claimers: [],
  }),
}));
vi.mock("@/rooms/application/open-room-summary", async (importOriginal) => ({
  ...(await importOriginal<typeof SealedRoomSummaryModule>()),
  openListedRoomSummary: vi.fn(sealedRoomSummaries.open),
}));
vi.mock("@/shared/backend/rpc", () => ({
  getSupabase: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/rooms/application/load-rooms", () => ({
  loadMyOpenRooms: vi.fn(async () => {}),
  loadHostedRooms: vi.fn(async () => {}),
}));
vi.mock("@/conversations/application/load-conversation", () => ({
  loadConversation: vi.fn(async () => null),
}));
vi.mock("./start-up", async (importOriginal) => {
  const actual = await importOriginal<typeof BootstrapModule>();
  return { ...actual, catchUpStartUp: vi.fn(actual.catchUpStartUp) };
});
vi.mock("@/conversations/application/catch-up-chat", async (importOriginal) => {
  const actual = await importOriginal<object>();
  return {
    ...actual,
    catchUpChat: vi.fn(),
    invalidateChatCatchUp: vi.fn(),
  };
});

vi.mock("@/groups/application/open-messages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/groups/application/open-messages")>()),
  openChatRows: vi.fn(),
}));

const uuid = (id: number) => `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`;
const CHAT_GROUP = uuid(1);
const CHAT_SENDER = uuid(2);
const rpcMock = vi.mocked(rpc);

const meUser: Me = {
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
    messages: true,
  },
};

const bootstrapResponse = {
  me: meUser,
  groups: [],
  serverTime: "2026-09-26T12:00:00.000Z",
};

const baseSnapshot: GroupSnapshot = {
  group: {
    id: CHAT_GROUP,
    kind: "group",
    name: "Viagem",
    creatorId: "user-1",
    dmUserA: null,
    dmUserB: null,
    ledgerVersion: 5,
    createdAt: "2026-09-01T10:00:00.000Z",
  },
  dmCounterparty: null,
  dmState: "normal",
  members: [],
  balances: [],
  guests: [],
  settlements: [],
  recentExpenses: [],
  expenseCount: 0,
  lastEventId: 20,
  unreadCount: 0,
  lastMessage: null,
  lastActivityAt: "2026-09-01T10:00:00.000Z",
  pairwiseEdges: [],
  archivedAt: null,
  financialHistorySharedAt: null,
  formerGuests: [],
  formerMembers: [],
};

const incomingMessage: ChatMessage = {
  id: uuid(101),
  clientId: uuid(201),
  groupId: CHAT_GROUP,
  senderId: CHAT_SENDER,
  content: "E aí pessoal!",
  erased: false,
  createdAt: "2026-09-05T12:00:00.000000Z",
  sender: {
    id: CHAT_SENDER,
    handle: "user2",
    name: "User Two",
    avatarUrl: null,
    isBot: false,
  },
};

describe("shouldRefreshGroup", () => {
  const folded: LedgerReadStatus = { kind: "ready", lastSeq: 5 };

  it("returns false for stale version and stale event", () => {
    const payload = {
      group_id: "group-1",
      ledger_version: 5,
      event_id: 20,
    };
    expect(shouldRefreshGroup(baseSnapshot, folded, payload)).toBe(false);

    const olderPayload = {
      group_id: "group-1",
      ledger_version: 4,
      event_id: 19,
    };
    expect(shouldRefreshGroup(baseSnapshot, folded, olderPayload)).toBe(false);
  });

  it("returns true for a version the metadata already names and the fold does not hold", () => {
    const payload = { group_id: "group-1", ledger_version: 5, event_id: 20 };
    expect(shouldRefreshGroup(baseSnapshot, { kind: "ready", lastSeq: 4 }, payload)).toBe(true);
    expect(shouldRefreshGroup(baseSnapshot, { kind: "error", code: "network" }, payload)).toBe(true);
  });

  it("returns true for a declined invite the fold already holds and the member list does not", () => {
    const declined = { group_id: "group-1", ledger_version: 6, event_id: null };
    expect(shouldRefreshGroup(baseSnapshot, { kind: "ready", lastSeq: 6 }, declined)).toBe(true);
  });

  it("returns true when ledger_version is newer", () => {
    const payload = {
      group_id: "group-1",
      ledger_version: 6,
      event_id: 20,
    };
    expect(shouldRefreshGroup(baseSnapshot, folded, payload)).toBe(true);
  });

  it("returns true when only event_id is newer", () => {
    const payload = {
      group_id: "group-1",
      ledger_version: 5,
      event_id: 21,
    };
    expect(shouldRefreshGroup(baseSnapshot, folded, payload)).toBe(true);
  });

  it("follows only the version when a declined invite brings no event", () => {
    const declined = { group_id: "group-1", ledger_version: 6, event_id: null };
    expect(shouldRefreshGroup(baseSnapshot, folded, declined)).toBe(true);
    expect(shouldRefreshGroup(baseSnapshot, folded, { ...declined, ledger_version: 5 })).toBe(false);
  });

  it("returns false for malformed payloads", () => {
    expect(shouldRefreshGroup(baseSnapshot, folded, null)).toBe(false);
    expect(shouldRefreshGroup(baseSnapshot, folded, undefined)).toBe(false);
    expect(shouldRefreshGroup(baseSnapshot, folded, {})).toBe(false);
    expect(
      shouldRefreshGroup(baseSnapshot, folded, {
        group_id: "group-1",
        ledger_version: "6",
        event_id: 21,
      }),
    ).toBe(false);
    expect(
      shouldRefreshGroup(baseSnapshot, folded, {
        group_id: 123,
        ledger_version: 6,
        event_id: 21,
      }),
    ).toBe(false);
    expect(
      shouldRefreshGroup(baseSnapshot, folded, {
        ledger_version: 6,
        event_id: 21,
      }),
    ).toBe(false);
  });

  it("returns true for unknown group with valid payload", () => {
    const payload = {
      group_id: "group-x",
      ledger_version: 1,
      event_id: 1,
    };
    expect(shouldRefreshGroup(undefined, { kind: "loading" }, payload)).toBe(true);
  });

  it("returns false for unknown group with malformed payload", () => {
    expect(shouldRefreshGroup(undefined, { kind: "loading" }, { bad: "payload" })).toBe(false);
  });
});

describe("mergeChatBroadcast", () => {
  beforeEach(() => {
    useAppStore.getState().reset();
  });

  it("appends new message and updates lastMessage and unreadCount for other sender", () => {
    useAppStore.setState({
      me: meUser,
      groups: { [CHAT_GROUP]: baseSnapshot },
      conversations: {},
    });

    const patch = mergeChatBroadcast(
      useAppStore.getState(),
      CHAT_GROUP,
      incomingMessage,
    );

    expect(patch.conversations?.[CHAT_GROUP]?.messages).toHaveLength(1);
    expect(patch.conversations?.[CHAT_GROUP]?.messages[0]).toEqual(
      incomingMessage,
    );
    expect(patch.groups?.[CHAT_GROUP]?.unreadCount).toBe(1);
    expect(patch.groups?.[CHAT_GROUP]?.lastMessage).toEqual({
      content: "E aí pessoal!",
      erased: false,
      senderId: CHAT_SENDER,
      createdAt: "2026-09-05T12:00:00.000000Z",
      sender: incomingMessage.sender,
    });
  });

  it("ignores a broadcast from a blocked sender without touching preview or unread", () => {
    useAppStore.setState({
      me: meUser,
      groups: { [CHAT_GROUP]: baseSnapshot },
      conversations: {},
      blockedUsers: [{ id: incomingMessage.senderId, handle: "blocked", name: "Blocked", avatarUrl: null, isBot: false }],
    });

    const patch = mergeChatBroadcast(useAppStore.getState(), CHAT_GROUP, incomingMessage);

    expect(patch).toEqual({});
  });

  it("does not bump unreadCount when message sender is me", () => {
    const myMessage: ChatMessage = {
      ...incomingMessage,
      senderId: meUser.id,
    };

    useAppStore.setState({
      me: meUser,
      groups: { [CHAT_GROUP]: baseSnapshot },
      conversations: {},
    });

    const patch = mergeChatBroadcast(
      useAppStore.getState(),
      CHAT_GROUP,
      myMessage,
    );

    expect(patch.conversations?.[CHAT_GROUP]?.messages).toHaveLength(1);
    expect(patch.groups?.[CHAT_GROUP]?.unreadCount).toBe(0);
    expect(patch.groups?.[CHAT_GROUP]?.lastMessage?.content).toBe(
      "E aí pessoal!",
    );
  });

  it("dedupes message by clientId", () => {
    useAppStore.setState({
      me: meUser,
      groups: { [CHAT_GROUP]: { ...baseSnapshot, unreadCount: 3 } },
      conversations: {
        [CHAT_GROUP]: {
          messages: [
            {
              ...incomingMessage,
              id: "temp-optimistic-id",
              clientId: incomingMessage.clientId,
            },
          ],
          events: [],
          messageCursor: null,
          messagesComplete: true,
          eventCursor: null,
          eventsComplete: true,
          readWatermark: null,
          reconcile: { status: "ready", readableThroughMessageId: null },
        },
      },
    });

    const patch = mergeChatBroadcast(
      useAppStore.getState(),
      CHAT_GROUP,
      incomingMessage,
    );

    expect(patch.conversations?.[CHAT_GROUP]?.messages).toHaveLength(1);
    expect(patch.conversations?.[CHAT_GROUP]?.messages[0]?.id).toBe(
      incomingMessage.id,
    );
    expect(patch.groups?.[CHAT_GROUP]?.unreadCount).toBe(3);
    expect(patch.groups?.[CHAT_GROUP]?.lastMessage?.content).toBe(
      "E aí pessoal!",
    );
  });

  it("replaces a held message with its erasure broadcast", () => {
    useAppStore.setState({
      me: meUser,
      groups: { [CHAT_GROUP]: baseSnapshot },
      conversations: {
        [CHAT_GROUP]: {
          messages: [incomingMessage],
          events: [],
          messageCursor: null,
          messagesComplete: true,
          eventCursor: null,
          eventsComplete: true,
          readWatermark: null,
          reconcile: { status: "ready", readableThroughMessageId: null },
        },
      },
    });

    const erasure: ChatMessage = { ...incomingMessage, content: null, erased: true };
    const patch = mergeChatBroadcast(useAppStore.getState(), CHAT_GROUP, erasure);

    expect(patch.conversations?.[CHAT_GROUP]?.messages).toHaveLength(1);
    expect(patch.conversations?.[CHAT_GROUP]?.messages[0]?.erased).toBe(true);
    expect(patch.conversations?.[CHAT_GROUP]?.messages[0]?.content).toBeNull();
    expect(patch.groups?.[CHAT_GROUP]?.unreadCount).toBe(0);
    expect(patch.groups?.[CHAT_GROUP]?.lastMessage?.erased).toBe(true);
  });

  it("does not move the preview backward or bump unread for an out-of-window erasure", () => {
    const window = [
      { ...incomingMessage, id: "m-2", clientId: "c-2", createdAt: "2026-09-05T12:00:00.000000Z" },
      { ...incomingMessage, id: "m-3", clientId: "c-3", createdAt: "2026-09-05T13:00:00.000Z" },
    ];
    useAppStore.setState({
      me: meUser,
      groups: {
        [CHAT_GROUP]: {
          ...baseSnapshot,
          unreadCount: 4,
          lastMessage: {
            content: "última mensagem",
            erased: false,
            senderId: CHAT_SENDER,
            createdAt: "2026-09-06T12:00:00.000Z",
            sender: incomingMessage.sender,
          },
        },
      },
      conversations: {
        [CHAT_GROUP]: {
          messages: window,
          events: [],
          messageCursor: { createdAt: "2026-09-05T12:00:00.000000Z", id: "m-2" },
          messagesComplete: false,
          eventCursor: null,
          eventsComplete: true,
          readWatermark: null,
          reconcile: { status: "ready", readableThroughMessageId: null },
        },
      },
    });

    const erasure: ChatMessage = {
      ...incomingMessage,
      content: null,
      erased: true,
      createdAt: "2026-09-04T12:00:00.000Z",
    };
    const patch = mergeChatBroadcast(useAppStore.getState(), CHAT_GROUP, erasure);

    expect(patch.conversations?.[CHAT_GROUP]?.messages).toEqual([erasure, ...window]);
    expect(patch.conversations?.[CHAT_GROUP]?.messageCursor).toEqual({ createdAt: window[0].createdAt, id: "m-2" });
    expect(patch.conversations?.[CHAT_GROUP]?.messagesComplete).toBe(false);
    expect(patch.groups?.[CHAT_GROUP]?.unreadCount).toBe(4);
    expect(patch.groups?.[CHAT_GROUP]?.lastMessage?.content).toBe(
      "última mensagem",
    );
    expect(patch.groups?.[CHAT_GROUP]?.lastMessage?.erased).toBe(false);
  });

  it("keeps an erased preview against an equal-timestamp cleartext copy", () => {
    useAppStore.setState({
      me: meUser,
      groups: {
        [CHAT_GROUP]: {
          ...baseSnapshot,
          unreadCount: 0,
          lastMessage: {
            content: null,
            erased: true,
            senderId: CHAT_SENDER,
            createdAt: "2026-09-05T12:00:00.000000Z",
            sender: incomingMessage.sender,
          },
        },
      },
      conversations: {},
    });

    const patch = mergeChatBroadcast(
      useAppStore.getState(),
      CHAT_GROUP,
      incomingMessage,
    );

    expect(patch).toEqual({});
    expect(useAppStore.getState().groups[CHAT_GROUP]?.lastMessage?.erased).toBe(true);
  });

  it("preserves the read watermark and does not count a replay behind it", () => {
    const watermark = { lastReadMessageId: uuid(102), lastReadAt: incomingMessage.createdAt };
    useAppStore.setState({
      me: meUser,
      groups: { [CHAT_GROUP]: { ...baseSnapshot, unreadCount: 2 } },
      conversations: {
        [CHAT_GROUP]: {
          messages: [], events: [], messageCursor: null, messagesComplete: true,
          eventCursor: null, eventsComplete: true, readWatermark: watermark,
          reconcile: { status: "ready", readableThroughMessageId: null },
        },
      },
    });

    const state = useAppStore.getState();
    const replay = mergeChatBroadcast(state, CHAT_GROUP, incomingMessage);
    expect(replay.groups?.[CHAT_GROUP]?.unreadCount).toBe(2);
    expect(replay.conversations?.[CHAT_GROUP]?.readWatermark).toBe(watermark);
    const newer = mergeChatBroadcast(state, CHAT_GROUP, { ...incomingMessage, id: uuid(103) });
    expect(newer.groups?.[CHAT_GROUP]?.unreadCount).toBe(3);
  });

  it("dedupes message by id", () => {
    useAppStore.setState({
      me: meUser,
      groups: { [CHAT_GROUP]: { ...baseSnapshot, unreadCount: 2 } },
      conversations: {
        [CHAT_GROUP]: {
          messages: [incomingMessage],
          events: [],
          messageCursor: null,
          messagesComplete: true,
          eventCursor: null,
          eventsComplete: true,
          readWatermark: null,
          reconcile: { status: "ready", readableThroughMessageId: null },
        },
      },
    });

    const patch = mergeChatBroadcast(
      useAppStore.getState(),
      CHAT_GROUP,
      incomingMessage,
    );

    expect(patch.conversations?.[CHAT_GROUP]?.messages).toHaveLength(1);
    expect(patch.groups?.[CHAT_GROUP]?.unreadCount).toBe(2);
  });
});

type BroadcastListener = (message: { payload: unknown }) => void | Promise<void>;

type StatusListener = (status: string) => void;

class FakeChannel {
  readonly topic: string;
  readonly config: unknown;
  readonly listeners = new Map<string, BroadcastListener[]>();
  statusCallback: StatusListener | null = null;
  subscribed = false;
  subscribedWhileClosing = false;

  constructor(topic: string, config: unknown) {
    this.topic = topic;
    this.config = config;
  }

  on(
    _kind: "broadcast",
    filter: { event: string },
    listener: BroadcastListener,
  ): this {
    const existing = this.listeners.get(filter.event) ?? [];
    existing.push(listener);
    this.listeners.set(filter.event, existing);
    return this;
  }

  subscribe(callback?: StatusListener): this {
    this.subscribed = true;
    if (disconnectingChecks > 0) this.subscribedWhileClosing = true;
    this.statusCallback = callback ?? null;
    return this;
  }

  emitStatus(status: string): void {
    this.statusCallback?.(status);
  }

  emit(event: string, payload: unknown): Promise<void[]> {
    return Promise.all((this.listeners.get(event) ?? []).map((listener) => listener({ payload })));
  }
}

let createdChannels: FakeChannel[] = [];
let removedChannels: FakeChannel[] = [];

// realtime-js reports a disconnecting socket until its close finishes; the fake reports it for a few checks.
let disconnectingChecks = 0;

function isDisconnecting(): boolean {
  if (disconnectingChecks === 0) return false;
  disconnectingChecks -= 1;
  return true;
}

function holdLeaves(): () => void {
  const openByTopic = new Map<string, FakeChannel>();
  const heldLeaves: Array<() => void> = [];
  let holding = true;
  vi.mocked(getSupabase).mockImplementation(
    () =>
      ({
        channel: (topic: string, config?: unknown) => {
          const existing = openByTopic.get(topic);
          if (existing) return existing;
          const channel = new FakeChannel(topic, config);
          createdChannels.push(channel);
          openByTopic.set(topic, channel);
          return channel;
        },
        removeChannel: (channel: FakeChannel) => {
          removedChannels.push(channel);
          const leave = () => {
            openByTopic.delete(channel.topic);
            channel.emitStatus("CLOSED");
            return "ok";
          };
          if (!holding) return Promise.resolve(leave());
          const { promise, resolve } = Promise.withResolvers<string>();
          heldLeaves.push(() => resolve(leave()));
          return promise;
        },
        realtime: { isDisconnecting },
      }) as unknown as SupabaseClient<Database>,
  );
  return () => {
    holding = false;
    const released = heldLeaves.splice(0);
    for (const release of released) release();
    // Only leaves released here open the close window; teardown leaves must not leak one into the next test.
    if (released.length > 0 && openByTopic.size === 0) disconnectingChecks = 3;
  };
}

describe("parseMembershipPayload", () => {
  it("accepts a payload with a string group_id", () => {
    expect(parseMembershipPayload({ group_id: "group-9" })).toEqual({
      group_id: "group-9",
    });
  });

  it("rejects malformed payloads", () => {
    expect(parseMembershipPayload(null)).toBeNull();
    expect(parseMembershipPayload("group-9")).toBeNull();
    expect(parseMembershipPayload(42)).toBeNull();
    expect(parseMembershipPayload({ group_id: null })).toBeNull();
    expect(parseMembershipPayload({ groupId: "group-9" })).toBeNull();
  });
});

describe("startLiveUpdates", () => {
  let stop: (() => void) | null = null;

  afterEach(async () => {
    stop?.();
    stop = null;
    await Promise.resolve();
    await Promise.resolve();
  });

  beforeEach(async () => {
    await catchUpStartUp().catch(() => {});
    vi.clearAllMocks();
    createdChannels = [];
    removedChannels = [];
    disconnectingChecks = 0;
    useAppStore.getState().reset();
    useKeyStore.getState().reset();
    rpcMock.mockResolvedValue(bootstrapResponse as never);

    const fakeSupabase = {
      channel: (topic: string, config?: unknown) => {
        const channel = new FakeChannel(topic, config);
        createdChannels.push(channel);
        return channel;
      },
      removeChannel: (channel: FakeChannel) => {
        removedChannels.push(channel);
        channel.emitStatus("CLOSED");
        return Promise.resolve("ok");
      },
      realtime: { isDisconnecting },
    };
    vi.mocked(getSupabase).mockImplementation(
      () => fakeSupabase as unknown as SupabaseClient<Database>,
    );
  });

  function groupChannel(groupId: string): FakeChannel {
    const channel = createdChannels.find((c) => c.topic === `group:${groupId}`);
    if (!channel) throw new Error(`group channel ${groupId} not opened`);
    return channel;
  }

  function userChannel(userId: string): FakeChannel {
    const channel = createdChannels.find((c) => c.topic === `user:${userId}`);
    if (!channel) throw new Error(`user channel for ${userId} not opened`);
    return channel;
  }

  function bootstrapReads(): number {
    return rpcMock.mock.calls.filter(([name]) => name === "bootstrap_ledger").length;
  }

  it("catches up a requester on join, recovery and foreground, and ignores invalid or stale hints", () => {
    const visibility = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", visibility);
    try {
      const hint = vi.fn();
      const id = "11111111-1111-4111-8111-111111111111";
      stop = subscribeDeviceApproval(meUser.id, hint);
      const channel = userChannel(meUser.id);
      expect(createdChannels).toEqual([channel]);
      expect(channel.config).toEqual({ config: { private: true } });
      channel.emitStatus("SUBSCRIBED");
      channel.emit("device_approval", { request_id: "invalid" });
      channel.emit("device_approval", { id: "broadcast-id", request_id: id });
      channel.emitStatus("CHANNEL_ERROR");
      channel.emitStatus("SUBSCRIBED");
      visibility.dispatchEvent(new Event("visibilitychange"));
      startNewSession();
      channel.emit("device_approval", { request_id: id });
      expect(hint.mock.calls).toEqual([[null], [id], [null], [null]]);
      expect(loadLockedGroups).not.toHaveBeenCalled();
      stop();
      stop = null;
      expect(removedChannels).toEqual([channel]);
    } finally {
      stop?.();
      stop = null;
      vi.unstubAllGlobals();
    }
  });

  it("opens the user channel with the membership event once me exists", () => {
    useAppStore.setState({ me: meUser });
    stop = startLiveUpdates();

    const channel = userChannel(meUser.id);
    expect(channel.config).toEqual({ config: { private: true } });
    expect(channel.subscribed).toBe(true);
    expect(channel.listeners.has("membership")).toBe(true);
  });

  it("sends a valid hint on the shell's channel to the inbox and the locked-ledger refresh, and malformed or disposed ones nowhere", () => {
    useAppStore.setState({ me: meUser });
    const hint = vi.fn();
    const id = "11111111-1111-4111-8111-111111111111";
    stop = startLiveUpdates(hint);
    const channel = userChannel(meUser.id);
    expect(createdChannels).toEqual([channel]);
    channel.emitStatus("SUBSCRIBED");
    channel.emit("device_approval", { request_id: id });
    channel.emit("device_approval", { request_id: "invalid" });
    channel.emit("device_approval", { request_id: id, group_id: "group-1" });
    channel.emitStatus("CHANNEL_ERROR");
    channel.emitStatus("SUBSCRIBED");
    expect(hint.mock.calls).toEqual([[null], [id], [null]]);
    expect(loadLockedGroups).toHaveBeenCalledOnce();

    stop();
    stop = null;
    channel.emit("device_approval", { request_id: id });
    expect(hint).toHaveBeenCalledTimes(3);
    expect(loadLockedGroups).toHaveBeenCalledOnce();
  });

  it("opens no user channel before sign-in and opens it when me appears", () => {
    stop = startLiveUpdates();
    expect(createdChannels).toStrictEqual([]);

    useAppStore.setState({ me: meUser });
    expect(createdChannels.map((c) => c.topic)).toStrictEqual([
      `user:${meUser.id}`,
    ]);
  });

  it("still opens group channels alongside the user channel", () => {
    useAppStore.setState({ me: meUser, groupOrder: ["group-1"] });
    stop = startLiveUpdates();

    expect(createdChannels.map((c) => c.topic)).toStrictEqual([
      "group:group-1",
      `user:${meUser.id}`,
    ]);
  });

  it("opens a group's channel only once the viewer has accepted its invite", () => {
    const invited: GroupMember = {
      groupId: CHAT_GROUP,
      userId: meUser.id,
      status: "invited",
      invitedBy: CHAT_SENDER,
      acceptedAt: null,
      user: meUser,
    };
    const accepted: GroupMember = { ...invited, status: "accepted", acceptedAt: "2026-09-26T12:00:00.000Z" };
    useAppStore.setState({
      me: meUser,
      groupOrder: [CHAT_GROUP],
      groups: { [CHAT_GROUP]: { ...baseSnapshot, members: [invited] } },
    });
    stop = startLiveUpdates();
    expect(createdChannels.map((c) => c.topic)).toStrictEqual([`user:${meUser.id}`]);

    useAppStore.getState().applyLedgerMetadata([metadataOfSnapshot({ ...baseSnapshot, members: [accepted] })]);

    expect(createdChannels.map((c) => c.topic)).toStrictEqual([
      `user:${meUser.id}`,
      `group:${CHAT_GROUP}`,
    ]);
    groupChannel(CHAT_GROUP).emitStatus("SUBSCRIBED");
    expect(loadGroup).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
  });

  it("replaces the user channel when me changes identity", () => {
    useAppStore.setState({ me: meUser });
    stop = startLiveUpdates();
    const first = userChannel(meUser.id);

    const otherUser: Me = { ...meUser, id: "user-2", handle: "user2" };
    useAppStore.setState({ me: otherUser });

    const second = userChannel(otherUser.id);
    expect(second).not.toBe(first);
    expect(removedChannels).toStrictEqual([first]);
  });

  it("reads bootstrap once for a valid membership broadcast", () => {
    useAppStore.setState({ me: meUser });
    stop = startLiveUpdates();

    userChannel(meUser.id).emit("membership", { group_id: "group-9" });

    expect(bootstrapReads()).toBe(1);
  });

  it("ignores malformed membership broadcasts", () => {
    useAppStore.setState({ me: meUser });
    stop = startLiveUpdates();
    const channel = userChannel(meUser.id);

    channel.emit("membership", { ledger_version: 3 });
    channel.emit("membership", "group-9");
    channel.emit("membership", null);

    expect(bootstrapReads()).toBe(0);
  });

  it("refreshes locked ledgers once per keyring announcement from a group or the user topic", () => {
    useAppStore.setState({ me: meUser, groupOrder: ["group-1"] });
    stop = startLiveUpdates();

    groupChannel("group-1").emit("keyring", { group_id: "group-1" });
    userChannel(meUser.id).emit("keyring", { group_id: "group-7" });

    expect(loadLockedGroups).toHaveBeenCalledTimes(2);
    expect(loadGroup).not.toHaveBeenCalled();
  });

  it("rebinds both topics after an auth change, even for the same account and groups", async () => {
    useAppStore.setState({ me: meUser, groupOrder: ["group-1"] });
    const hint = vi.fn();
    const id = "11111111-1111-4111-8111-111111111111";
    stop = startLiveUpdates(hint);
    const [oldGroup, oldUser] = createdChannels;

    startNewSession();
    expect(removedChannels).toEqual([oldUser, oldGroup]);
    await vi.waitFor(() => expect(createdChannels).toHaveLength(4));
    const [, , freshGroup, freshUser] = createdChannels;
    expect([freshGroup.topic, freshUser.topic]).toEqual(["group:group-1", `user:${meUser.id}`]);

    oldUser.emit("device_approval", { request_id: id });
    oldUser.emit("keyring", { group_id: "group-1" });
    oldGroup.emit("keyring", { group_id: "group-1" });
    expect(hint).not.toHaveBeenCalled();
    expect(loadLockedGroups).not.toHaveBeenCalled();

    freshUser.emit("device_approval", { request_id: id });
    freshGroup.emit("keyring", { group_id: "group-1" });
    expect(hint).toHaveBeenCalledExactlyOnceWith(id);
    expect(loadLockedGroups).toHaveBeenCalledTimes(2);
  });

  it("routes a mixed device and keyring burst to the locked-ledger refresh and the hint channel", () => {
    const hint = vi.fn();
    const id = "11111111-1111-4111-8111-111111111111";
    useAppStore.setState({ me: meUser, groupOrder: ["group-1"] });
    stop = startLiveUpdates(hint);

    groupChannel("group-1").emit("keyring", { group_id: "group-1" });
    userChannel(meUser.id).emit("device_approval", { request_id: id });
    userChannel(meUser.id).emit("keyring", { group_id: "group-1" });
    userChannel(meUser.id).emit("device_approval", { request_id: id });

    expect(hint.mock.calls).toEqual([[id], [id]]);
    expect(loadLockedGroups).toHaveBeenCalledTimes(4);
  });

  it("catches up a first join through its pass and reads all groups together per recovery", () => {
    useAppStore.setState({ me: meUser, groupOrder: ["group-1"] });
    stop = startLiveUpdates();
    const channel = createdChannels.find((c) => c.topic === "group:group-1");
    if (!channel) throw new Error("group channel not opened");

    channel.emitStatus("SUBSCRIBED");
    expect(loadGroup).not.toHaveBeenCalled();
    expect(bootstrapReads()).toBe(0);

    userChannel(meUser.id).emitStatus("SUBSCRIBED");
    expect(bootstrapReads()).toBe(1);
    expect(loadGroup).not.toHaveBeenCalled();

    channel.emitStatus("SUBSCRIBED");
    expect(loadGroup).not.toHaveBeenCalled();
    expect(bootstrapReads()).toBe(1);

    channel.emitStatus("CHANNEL_ERROR");
    channel.emitStatus("TIMED_OUT");
    expect(catchUpGroup).not.toHaveBeenCalled();
    channel.emitStatus("SUBSCRIBED");
    expect(catchUpGroup).toHaveBeenCalledTimes(1);
    expect(bootstrapReads()).toBe(1);

    channel.emitStatus("CHANNEL_ERROR");
    channel.emitStatus("SUBSCRIBED");
    expect(catchUpGroup).toHaveBeenCalledTimes(2);
    expect(loadGroup).not.toHaveBeenCalled();
  });

  it("catches up a group whose first join failed once it later subscribes", () => {
    useAppStore.setState({ groupOrder: ["group-error", "group-timeout"] });
    stop = startLiveUpdates();
    const failed = groupChannel("group-error");
    const timedOut = groupChannel("group-timeout");

    failed.emitStatus("CHANNEL_ERROR");
    timedOut.emitStatus("TIMED_OUT");
    expect(bootstrapReads()).toBe(0);
    expect(catchUpGroup).not.toHaveBeenCalled();

    failed.emitStatus("SUBSCRIBED");
    expect(catchUpGroup).toHaveBeenCalledTimes(1);

    timedOut.emitStatus("SUBSCRIBED");
    expect(catchUpGroup).toHaveBeenCalledTimes(2);
    expect(loadGroup).not.toHaveBeenCalled();
  });

  it("catches up again for a group channel added after startup", () => {
    useAppStore.setState({ groupOrder: ["group-1"] });
    stop = startLiveUpdates();
    groupChannel("group-1").emitStatus("SUBSCRIBED");
    expect(loadGroup).toHaveBeenCalledExactlyOnceWith("group-1");
    expect(bootstrapReads()).toBe(0);

    useAppStore.setState({ groupOrder: ["group-1", "group-2"] });
    groupChannel("group-2").emitStatus("SUBSCRIBED");

    expect(loadGroup).toHaveBeenLastCalledWith("group-2");
    expect(loadGroup).toHaveBeenCalledTimes(2);
    expect(bootstrapReads()).toBe(0);
  });

  it("catches up once for several groups joining in one pass", () => {
    useAppStore.setState({ groupOrder: ["group-1", "group-2", "group-3"] });
    stop = startLiveUpdates();

    groupChannel("group-1").emitStatus("SUBSCRIBED");
    groupChannel("group-2").emitStatus("SUBSCRIBED");
    expect(bootstrapReads()).toBe(0);
    expect(loadGroup).not.toHaveBeenCalled();

    groupChannel("group-3").emitStatus("SUBSCRIBED");

    expect(bootstrapReads()).toBe(1);
    expect(loadGroup).not.toHaveBeenCalled();
  });

  it("catches up once for the user channel plus groups in one pass", () => {
    useAppStore.setState({ me: meUser, groupOrder: ["group-1", "group-2"] });
    stop = startLiveUpdates();

    groupChannel("group-1").emitStatus("SUBSCRIBED");
    userChannel(meUser.id).emitStatus("SUBSCRIBED");
    expect(bootstrapReads()).toBe(0);
    expect(loadGroup).not.toHaveBeenCalled();

    groupChannel("group-2").emitStatus("SUBSCRIBED");

    expect(bootstrapReads()).toBe(1);
    expect(loadGroup).not.toHaveBeenCalled();
  });

  it("drops a group removed while pending and flushes the rest of its pass", () => {
    useAppStore.setState({ groupOrder: ["group-1", "group-2"] });
    stop = startLiveUpdates();
    const removed = groupChannel("group-1");

    useAppStore.setState({ groupOrder: ["group-2"] });

    expect(removedChannels).toContain(removed);
    expect(bootstrapReads()).toBe(0);
    expect(loadGroup).not.toHaveBeenCalled();

    groupChannel("group-2").emitStatus("SUBSCRIBED");

    expect(loadGroup).toHaveBeenCalledExactlyOnceWith("group-2");
    expect(bootstrapReads()).toBe(0);
  });

  it("does not catch up a group that joined and was removed before its pass flushed", () => {
    useAppStore.setState({ groupOrder: ["group-1", "group-2"] });
    stop = startLiveUpdates();

    groupChannel("group-1").emitStatus("SUBSCRIBED");
    useAppStore.setState({ groupOrder: ["group-2"] });
    groupChannel("group-2").emitStatus("SUBSCRIBED");

    expect(loadGroup).toHaveBeenCalledExactlyOnceWith("group-2");
    expect(bootstrapReads()).toBe(0);
  });

  it("flushes a later pass independently while an earlier pass is pending", () => {
    useAppStore.setState({ groupOrder: ["group-1"] });
    stop = startLiveUpdates();

    useAppStore.setState({ groupOrder: ["group-1", "group-2"] });
    groupChannel("group-2").emitStatus("SUBSCRIBED");
    expect(loadGroup).toHaveBeenCalledExactlyOnceWith("group-2");
    expect(bootstrapReads()).toBe(0);

    groupChannel("group-1").emitStatus("SUBSCRIBED");

    expect(loadGroup).toHaveBeenLastCalledWith("group-1");
    expect(loadGroup).toHaveBeenCalledTimes(2);
    expect(bootstrapReads()).toBe(0);
  });

  it("subscribes a fresh channel for a group removed and re-added", async () => {
    useAppStore.setState({ groupOrder: ["group-1"] });
    stop = startLiveUpdates();
    const original = groupChannel("group-1");
    original.emitStatus("SUBSCRIBED");
    expect(loadGroup).toHaveBeenCalledExactlyOnceWith("group-1");

    useAppStore.setState({ groupOrder: [] });
    useAppStore.setState({ groupOrder: ["group-1"] });

    expect(removedChannels).toEqual([original]);
    await vi.waitFor(() => expect(createdChannels).toHaveLength(2));
    const fresh = createdChannels[1];
    if (!fresh) throw new Error("re-added group channel not opened");
    expect(fresh.topic).toBe("group:group-1");
    expect(fresh.subscribed).toBe(true);

    fresh.emitStatus("SUBSCRIBED");
    expect(loadGroup).toHaveBeenCalledTimes(2);

    fresh.emit("ledger", { group_id: "group-1", ledger_version: 6, event_id: 21 });
    expect(loadGroup).toHaveBeenCalledTimes(3);
  });

  it("ignores channel statuses after the signed-in account changed", () => {
    useAppStore.setState({ me: meUser, groupOrder: ["group-1"] });
    stop = startLiveUpdates();
    startNewSession();
    const channel = groupChannel("group-1");

    channel.emitStatus("SUBSCRIBED");
    channel.emitStatus("CHANNEL_ERROR");
    channel.emitStatus("SUBSCRIBED");

    expect(bootstrapReads()).toBe(0);
    expect(loadGroup).not.toHaveBeenCalled();
  });

  it("removes the user channel on cleanup", () => {
    useAppStore.setState({ me: meUser });
    stop = startLiveUpdates();
    const channel = userChannel(meUser.id);

    stop();

    expect(removedChannels).toStrictEqual([channel]);
  });

  it("reopens the user topic only after the stopped channel has left", async () => {
    useAppStore.setState({ me: meUser });
    const releaseLeaves = holdLeaves();

    try {
      stop = startLiveUpdates();
      const leaving = userChannel(meUser.id);
      stop();
      stop = null;
      expect(removedChannels).toStrictEqual([leaving]);

      stop = startLiveUpdates();
      expect(createdChannels).toHaveLength(1);

      releaseLeaves();
      await vi.waitFor(() => expect(createdChannels).toHaveLength(2));
      const reopened = createdChannels[1];
      expect(reopened).not.toBe(leaving);
      expect(reopened.topic).toBe(`user:${meUser.id}`);
      expect(reopened.subscribed).toBe(true);
    } finally {
      releaseLeaves();
    }
  });

  it("opens the device-approval topic only after the stopped user channel has left", async () => {
    useAppStore.setState({ me: meUser });
    const visibility = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", visibility);
    const releaseLeaves = holdLeaves();
    try {
      stop = startLiveUpdates();
      const leaving = userChannel(meUser.id);
      stop();
      stop = null;

      const hint = vi.fn();
      const id = "11111111-1111-4111-8111-111111111111";
      const unsubscribe = subscribeDeviceApproval(meUser.id, hint);
      expect(createdChannels).toHaveLength(1);

      releaseLeaves();
      await vi.waitFor(() => expect(createdChannels).toHaveLength(2));
      const reopened = createdChannels[1];
      expect(reopened).not.toBe(leaving);
      reopened.emitStatus("SUBSCRIBED");
      reopened.emit("device_approval", { request_id: id });
      expect(hint).toHaveBeenLastCalledWith(id);

      unsubscribe();
    } finally {
      releaseLeaves();
      vi.unstubAllGlobals();
    }
  });

  it("reopens device approval after another owner removes the shared user channel it joined", async () => {
    useAppStore.setState({ me: meUser });
    const visibility = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", visibility);
    const releaseLeaves = holdLeaves();
    try {
      stop = startLiveUpdates();
      const hint = vi.fn();
      const id = "11111111-1111-4111-8111-111111111111";
      const unsubscribe = subscribeDeviceApproval(meUser.id, hint);
      expect(createdChannels).toHaveLength(1);
      stop();
      stop = null;

      releaseLeaves();
      await vi.waitFor(() => expect(createdChannels).toHaveLength(2));
      const reopened = createdChannels[1];
      expect(reopened.topic).toBe(`user:${meUser.id}`);
      expect(reopened.subscribedWhileClosing).toBe(false);
      reopened.emitStatus("SUBSCRIBED");
      reopened.emit("device_approval", { request_id: id });
      expect(hint.mock.calls).toEqual([[null], [id]]);

      unsubscribe();
    } finally {
      releaseLeaves();
      vi.unstubAllGlobals();
    }
  });

  it("reopens the user topic after the device-approval owner removes the shared channel", async () => {
    useAppStore.setState({ me: meUser });
    const visibility = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", visibility);
    const releaseLeaves = holdLeaves();
    try {
      const unsubscribe = subscribeDeviceApproval(meUser.id, vi.fn());
      stop = startLiveUpdates();
      expect(createdChannels).toHaveLength(1);

      unsubscribe();
      releaseLeaves();
      await vi.waitFor(() => expect(createdChannels).toHaveLength(2));
      expect(createdChannels[1].topic).toBe(`user:${meUser.id}`);
      expect(createdChannels[1].subscribedWhileClosing).toBe(false);
    } finally {
      releaseLeaves();
      vi.unstubAllGlobals();
    }
  });

  it("catches up when the user channel recovers after a drop", () => {
    useAppStore.setState({ me: meUser });
    stop = startLiveUpdates();
    const channel = userChannel(meUser.id);

    channel.emitStatus("CHANNEL_ERROR");
    expect(bootstrapReads()).toBe(0);

    channel.emitStatus("SUBSCRIBED");

    expect(bootstrapReads()).toBe(1);
    expect(loadGroup).not.toHaveBeenCalled();
  });

  describe("private user topic content", () => {
    const roomSummary = {
      id: "00000000-0000-4000-8000-000000000021",
      groupId: CHAT_GROUP,
      status: "open",
      revision: 4,
      headerCt: "\\x00",
      summaryCt: "\\x00",
      itemCount: 3,
      ownedItemCount: 1,
      claimers: [{ participantId: "00000000-0000-4000-8000-000000000023", userId: null, personCt: null }],
      host: { id: "00000000-0000-4000-8000-000000000022", handle: "bruno", name: "Bruno", avatarUrl: null, isBot: false },
      createdAt: "2026-09-25T20:00:00.000Z",
      expenseId: null,
    };

    const CHAT_EVENT = "sealed_message";
    const INACTIVE_CHAT_EVENT = "message";
    const { id, clientId, groupId, senderId, createdAt, sender } = incomingMessage;
    const chatIdentity = { id, clientId, groupId, senderId, createdAt, sender };
    const sealedRow: SealedChatLive = {
      ...chatIdentity, erased: false, epoch: 1, senderGeneration: 1,
      ct: "\\x" + "00".repeat(CHAT_CT_MIN_BYTES), commitment: "\\x" + "00".repeat(32),
      signature: "\\x" + "00".repeat(64),
    };
    const sealedErasure: SealedChatTombstone = {
      ...chatIdentity, erased: true, epoch: null, senderGeneration: null,
      ct: null, commitment: null, signature: null,
    };
    const verifiedRow: ChatViewRow = {
      ...chatIdentity, erased: false, content: "E aí pessoal!",
      evidence: {
        scope: { groupId, clientId, senderId, epoch: 1, senderGeneration: 1 },
        commitment: new Uint8Array(32), signature: new Uint8Array(64), salt: "A".repeat(43),
      },
    };

    const openMock = vi.mocked(openChatRows);
    beforeEach(() => {
      openMock.mockReset().mockResolvedValue([verifiedRow]);
      vi.mocked(openListedRoomSummary).mockClear();
    });

    function emitChat(channel: FakeChannel, payload: unknown): Promise<void> {
      const listener = channel.listeners.get(CHAT_EVENT)?.[0];
      if (!listener) throw new Error(`missing ${CHAT_EVENT} listener`);
      return Promise.resolve(listener({ payload }));
    }

    function receiveSealed(message: unknown, groupId = CHAT_GROUP): Promise<void> {
      const session = currentSession();
      return handleUserChatBroadcast(chatPayload({ groupId, message }), {
        viewerId: meUser.id,
        isCurrent: () => currentSession() === session,
      });
    }

    function chatPayload(overrides: { groupId?: string; message?: unknown } = {}): Record<string, unknown> {
      return {
        group_id: overrides.groupId ?? incomingMessage.groupId,
        message: overrides.message ?? sealedRow,
        id: "transport-1",
      };
    }

    let chatSubscriptions: Array<() => void> = [];

    afterEach(() => {
      for (const unsubscribe of chatSubscriptions) unsubscribe();
      chatSubscriptions = [];
    });

    function member(
      groupId: string,
      user: typeof meUser,
      status: GroupMember["status"],
    ): GroupMember {
      return {
        groupId,
        userId: user.id,
        status,
        invitedBy: null,
        acceptedAt: null,
        user,
      };
    }

    function snapshotWith(
      groupId: string,
      members: GroupMember[],
    ): GroupSnapshot {
      return {
        ...baseSnapshot,
        group: { ...baseSnapshot.group, id: groupId },
        members,
      };
    }

    function openChat(groupId: string): void {
      chatSubscriptions.push(subscribeChat(groupId));
    }

    function joinUserTopic(): void {
      userChannel(meUser.id).emitStatus("SUBSCRIBED");
    }

    function seedConversation(
      status: "loading" | "error",
      readableThroughMessageId: string | null,
    ): void {
      useAppStore.setState({
        conversations: {
          [CHAT_GROUP]: {
            messages: [],
            events: [],
            messageCursor: null,
            messagesComplete: true,
            eventCursor: null,
            eventsComplete: true,
            readWatermark: null,
            reconcile: { status, readableThroughMessageId },
          },
        },
      });
    }

    function seedGroup(): void {
      useAppStore.setState({
        me: meUser,
        groupOrder: [CHAT_GROUP],
        groups: { [CHAT_GROUP]: snapshotWith(CHAT_GROUP, [member(CHAT_GROUP, meUser, "accepted")]) },
      });
      stop = startLiveUpdates();
    }

    it("syncs the list once on open and once on focus without reconciling its chats", () => {
      const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
      vi.stubGlobal("document", doc);
      const release = watchConversationList([CHAT_GROUP, uuid(3), uuid(4)]);
      try {
        expect(loadAllGroups).toHaveBeenCalledOnce();
        doc.dispatchEvent(new Event("visibilitychange"));
        expect(loadAllGroups).toHaveBeenCalledTimes(2);
        expect(catchUpChat).not.toHaveBeenCalled();
        startNewSession();
        doc.dispatchEvent(new Event("visibilitychange"));
        expect(loadAllGroups).toHaveBeenCalledTimes(2);
      } finally {
        release();
        vi.unstubAllGlobals();
      }
    });

    it("patches the preview and unread count with only the list watching", async () => {
      seedGroup();
      chatSubscriptions.push(watchConversationList([CHAT_GROUP]));
      joinUserTopic();

      await emitChat(userChannel(meUser.id), chatPayload());

      const group = useAppStore.getState().groups[CHAT_GROUP];
      expect(group.lastMessage?.content).toBe("E aí pessoal!");
      expect(group.unreadCount).toBe(1);
    });

    it("keeps live previews after the chat screen closes while the list is open", async () => {
      seedGroup();
      chatSubscriptions.push(watchConversationList([CHAT_GROUP]));
      const closeChat = subscribeChat(CHAT_GROUP);
      joinUserTopic();
      closeChat();

      await emitChat(userChannel(meUser.id), chatPayload());

      expect(useAppStore.getState().groups[CHAT_GROUP].lastMessage?.content).toBe("E aí pessoal!");
      expect(useAppStore.getState().groups[CHAT_GROUP].unreadCount).toBe(1);
    });

    it("reconciles history holders and syncs the list once on user-topic join", () => {
      seedGroup();
      chatSubscriptions.push(watchConversationList([CHAT_GROUP, uuid(3)]));
      openChat(CHAT_GROUP);
      vi.mocked(loadAllGroups).mockClear();
      vi.mocked(catchUpChat).mockClear();

      joinUserTopic();

      expect(loadAllGroups).toHaveBeenCalledOnce();
      expect(catchUpChat).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
    });

    it("stops syncing on focus and releases preview access when the list closes", async () => {
      seedGroup();
      joinUserTopic();
      const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
      vi.stubGlobal("document", doc);
      const release = watchConversationList([CHAT_GROUP]);
      try {
        release();
        release();
        doc.dispatchEvent(new Event("visibilitychange"));
        await emitChat(userChannel(meUser.id), chatPayload());

        expect(loadAllGroups).toHaveBeenCalledOnce();
        expect(invalidateChatCatchUp).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
        expect(useAppStore.getState().groups[CHAT_GROUP].lastMessage).toBeNull();
        expect(useAppStore.getState().groups[CHAT_GROUP].unreadCount).toBe(0);
      } finally {
        release();
        vi.unstubAllGlobals();
      }
    });

    it("patches the conversation from a user-topic chat message", async () => {
      seedGroup();
      openChat(CHAT_GROUP);
      expect(catchUpChat).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
      joinUserTopic();
      expect(catchUpChat).toHaveBeenCalledTimes(2);
      expect(catchUpChat).toHaveBeenLastCalledWith(CHAT_GROUP);

      const channel = userChannel(meUser.id);
      expect(channel.listeners.has(CHAT_EVENT)).toBe(true);
      expect(channel.listeners.has(INACTIVE_CHAT_EVENT)).toBe(false);
      expect(groupChannel(CHAT_GROUP).listeners.has(CHAT_EVENT)).toBe(false);
      channel.emit(INACTIVE_CHAT_EVENT, chatPayload({ message: incomingMessage }));
      expect(useAppStore.getState().conversations).toEqual({});
      await emitChat(channel, chatPayload());

      const state = useAppStore.getState();
      expect(state.conversations[CHAT_GROUP]?.messages).toEqual([expect.objectContaining(incomingMessage)]);
      expect(state.groups[CHAT_GROUP]?.unreadCount).toBe(1);
      expect(state.groups[CHAT_GROUP]?.lastMessage).toEqual({
        content: "E aí pessoal!",
        erased: false,
        senderId: CHAT_SENDER,
        createdAt: "2026-09-05T12:00:00.000000Z",
        sender: incomingMessage.sender,
      });
      expect(loadGroup).not.toHaveBeenCalled();
      expect(catchUpChat).toHaveBeenCalledTimes(3);
    });

    it("merges a repeated message once", async () => {
      seedGroup();
      openChat(CHAT_GROUP);
      joinUserTopic();
      const channel = userChannel(meUser.id);

      await emitChat(channel, chatPayload());
      await emitChat(channel, chatPayload());

      const state = useAppStore.getState();
      expect(state.conversations[CHAT_GROUP]?.messages).toHaveLength(1);
      expect(state.groups[CHAT_GROUP]?.unreadCount).toBe(1);
    });

    it("does not reconcile an out-of-window erasure broadcast", async () => {
      seedGroup();
      openChat(CHAT_GROUP);
      joinUserTopic();
      useAppStore.setState({
        conversations: {
          [CHAT_GROUP]: {
            messages: [
              { ...incomingMessage, id: "m-2", clientId: "c-2", createdAt: "2026-09-05T12:00:00.000000Z" },
            ],
            events: [],
            messageCursor: null,
            messagesComplete: false,
            eventCursor: null,
            eventsComplete: true,
            readWatermark: null,
            reconcile: { status: "ready", readableThroughMessageId: null },
          },
        },
      });

      await emitChat(
        userChannel(meUser.id),
        chatPayload({
          message: {
            ...sealedErasure,
            id: uuid(100),
            clientId: uuid(200),
            createdAt: "2026-09-04T12:00:00.000000Z",
          },
        }),
      );

      expect(catchUpChat).toHaveBeenCalledTimes(2);
      expect(useAppStore.getState().conversations[CHAT_GROUP]?.messages[0]?.erased).toBe(true);
      expect(openMock).not.toHaveBeenCalled();
    });

    it("patches a below-floor live row, keeps the newer preview and reconciles the gap", async () => {
      seedGroup();
      openChat(CHAT_GROUP);
      joinUserTopic();
      useAppStore.setState({
        groups: {
          [CHAT_GROUP]: {
            ...snapshotWith(CHAT_GROUP, [member(CHAT_GROUP, meUser, "accepted")]),
            lastMessage: {
              content: "última mensagem",
              erased: false,
              senderId: CHAT_SENDER,
              createdAt: "2026-09-06T12:00:00.000Z",
              sender: incomingMessage.sender,
            },
          },
        },
        conversations: {
          [CHAT_GROUP]: {
            messages: [
              { ...incomingMessage, id: "m-2", clientId: "c-2", createdAt: "2026-09-05T12:00:00.000000Z" },
            ],
            events: [],
            messageCursor: { createdAt: "2026-09-05T12:00:00.000000Z", id: "m-2" },
            messagesComplete: false,
            eventCursor: null,
            eventsComplete: true,
            readWatermark: null,
            reconcile: { status: "ready", readableThroughMessageId: null },
          },
        },
      });
      vi.mocked(catchUpChat).mockClear();
      const belowFloor: ChatViewRow = {
        ...chatIdentity,
        id: uuid(104),
        clientId: uuid(204),
        createdAt: "2026-09-05T11:00:00.000000Z",
        erased: false,
        content: "Mensagem antiga",
        evidence: verifiedRow.evidence,
      };
      openMock.mockResolvedValueOnce([belowFloor]);

      await emitChat(
        userChannel(meUser.id),
        chatPayload({
          message: {
            ...sealedRow,
            id: uuid(104),
            clientId: uuid(204),
            createdAt: "2026-09-05T11:00:00.000000Z",
          },
        }),
      );

      const state = useAppStore.getState();
      expect(state.conversations[CHAT_GROUP]?.messages).toHaveLength(2);
      expect(state.conversations[CHAT_GROUP]?.messages[0]).toMatchObject({
        id: uuid(104),
        content: "Mensagem antiga",
      });
      expect(state.conversations[CHAT_GROUP]?.messageCursor).toEqual({
        createdAt: "2026-09-05T12:00:00.000000Z",
        id: "m-2",
      });
      expect(state.groups[CHAT_GROUP]?.lastMessage?.content).toBe("última mensagem");
      expect(state.groups[CHAT_GROUP]?.unreadCount).toBe(1);
      expect(catchUpChat).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
    });

    it("does not merge a user-topic message for a chat without an active subscription", async () => {
      seedGroup();
      joinUserTopic();
      vi.mocked(loadMyOpenRooms).mockClear();
      const channel = userChannel(meUser.id);

      await emitChat(channel, chatPayload());

      const state = useAppStore.getState();
      expect(state.conversations).toEqual({});
      expect(state.groups[CHAT_GROUP]?.unreadCount).toBe(0);
      expect(state.groups[CHAT_GROUP]?.lastMessage).toBeNull();
      expect(loadGroup).not.toHaveBeenCalled();
      expect(loadMyOpenRooms).not.toHaveBeenCalled();
      expect(catchUpChat).not.toHaveBeenCalled();
    });

    it("holds a live row while a head catch-up is in flight and marks the run dirty", async () => {
      seedGroup();
      openChat(CHAT_GROUP);
      joinUserTopic();
      seedConversation("loading", "msg-99");
      vi.mocked(catchUpChat).mockClear();

      await emitChat(userChannel(meUser.id), chatPayload());

      const conversation = useAppStore.getState().conversations[CHAT_GROUP];
      expect(conversation?.messages).toEqual([]);
      expect(conversation?.reconcile.status).toBe("loading");
      expect(conversation?.reconcile.readableThroughMessageId).toBe("msg-99");
      expect(conversation?.messagesComplete).toBe(true);
      expect(catchUpChat).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
    });

    it("holds a live row while a failed catch-up left an error status", async () => {
      seedGroup();
      openChat(CHAT_GROUP);
      joinUserTopic();
      seedConversation("error", null);
      vi.mocked(catchUpChat).mockClear();

      await emitChat(userChannel(meUser.id), chatPayload());

      const conversation = useAppStore.getState().conversations[CHAT_GROUP];
      expect(conversation?.messages).toEqual([]);
      expect(conversation?.reconcile.status).toBe("error");
      expect(catchUpChat).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
    });

    it("admits a live row again once a dirty catch-up has settled", async () => {
      seedGroup();
      openChat(CHAT_GROUP);
      joinUserTopic();
      seedConversation("loading", null);
      vi.mocked(catchUpChat).mockClear();

      await emitChat(userChannel(meUser.id), chatPayload());
      expect(useAppStore.getState().conversations[CHAT_GROUP]?.messages).toEqual([]);
      expect(catchUpChat).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);

      useAppStore.getState().setConversationReconcile(CHAT_GROUP, "ready");
      await emitChat(userChannel(meUser.id), chatPayload());

      const state = useAppStore.getState();
      expect(state.conversations[CHAT_GROUP]?.messages).toEqual([expect.objectContaining(incomingMessage)]);
      expect(state.groups[CHAT_GROUP]?.unreadCount).toBe(1);
      expect(state.groups[CHAT_GROUP]?.lastMessage).toEqual({
        content: "E aí pessoal!",
        erased: false,
        senderId: CHAT_SENDER,
        createdAt: "2026-09-05T12:00:00.000000Z",
        sender: incomingMessage.sender,
      });
      expect(catchUpChat).toHaveBeenCalledTimes(2);
    });

    it("drops malformed payloads and messages for groups not in state", async () => {
      seedGroup();
      openChat(CHAT_GROUP);
      joinUserTopic();
      const channel = userChannel(meUser.id);

      await emitChat(channel, null);
      await emitChat(channel, { group_id: CHAT_GROUP });
      await emitChat(channel, { ...chatPayload(), extra: true });
      await emitChat(channel, chatPayload({ message: incomingMessage }));
      await emitChat(channel, chatPayload({ message: { ...sealedRow, ct: 42 } }));
      await emitChat(channel, chatPayload({ groupId: "group-unknown" }));

      const state = useAppStore.getState();
      expect(state.conversations).toEqual({});
      expect(state.groups[CHAT_GROUP]?.unreadCount).toBe(0);
      expect(loadGroup).not.toHaveBeenCalled();
    });

    it("filters a sealed broadcast before opening any row outside the live viewer scope", async () => {
      seedGroup();
      await receiveSealed(sealedRow); // No open thread.
      openChat(CHAT_GROUP);
      openChat(uuid(9));
      await receiveSealed({ ...sealedRow, groupId: uuid(9) }); // Wrong inner group.
      await receiveSealed({ ...sealedRow, groupId: uuid(9) }, uuid(9)); // Unknown group.
      await receiveSealed(incomingMessage); // Even a well-formed clear row is not a sealed row.
      await receiveSealed({ ...sealedRow, sender: { ...incomingMessage.sender, id: uuid(9) } });
      await handleUserChatBroadcast(chatPayload({ message: sealedRow }), { viewerId: meUser.id, isCurrent: () => false });
      await handleUserChatBroadcast(chatPayload({ message: sealedRow }), { viewerId: uuid(9), isCurrent: () => true });
      const allowed = useAppStore.getState().groups;
      useAppStore.setState({ groups: { [CHAT_GROUP]: snapshotWith(CHAT_GROUP, [member(CHAT_GROUP, meUser, "invited")]) } });
      await receiveSealed(sealedRow);
      if (sender === null) throw new Error("expected sender fixture");
      useAppStore.setState({ groups: allowed, blockedUsers: [sender] });
      await receiveSealed(sealedRow);

      expect(openMock).not.toHaveBeenCalled();
      expect(useAppStore.getState().conversations).toEqual({});
      expect(loadGroup).not.toHaveBeenCalled();
    });

    it.each(["locked", "invalid"] as const)("keeps a %s row and counts it once even when later opened", async (status) => {
      seedGroup();
      openChat(CHAT_GROUP);
      const unavailable: ChatViewRow = { ...chatIdentity, erased: false, content: null, evidence: null, status };
      openMock.mockResolvedValueOnce([unavailable]);
      await receiveSealed(sealedRow);
      const locked = useAppStore.getState();
      expect(locked.conversations[CHAT_GROUP]?.messages).toEqual([unavailable]);
      expect(locked.groups[CHAT_GROUP]?.lastMessage).toEqual({ senderId, createdAt, sender, erased: false, content: null, status });
      expect(locked.groups[CHAT_GROUP]?.unreadCount).toBe(1);
      expect(openMock).toHaveBeenCalledExactlyOnceWith([sealedRow]);

      await receiveSealed(sealedRow);
      openMock.mockResolvedValueOnce([unavailable]);
      await receiveSealed(sealedRow);
      const opened = useAppStore.getState();
      expect(opened.conversations[CHAT_GROUP]?.messages).toEqual([verifiedRow]);
      expect(opened.groups[CHAT_GROUP]?.lastMessage).toEqual({ senderId, createdAt, sender, erased: false, content: incomingMessage.content });
      expect(opened.groups[CHAT_GROUP]?.unreadCount).toBe(1);
      expect(openMock).toHaveBeenCalledTimes(3);
      expect(loadGroup).not.toHaveBeenCalled();
      expect(catchUpChat).toHaveBeenCalledTimes(4);
    });

    it.each(["auth", "group", "membership", "block", "thread"] as const)(
      "discards an opening result when %s scope was lost, even if the group returns",
      async (kind) => {
        seedGroup();
        const close = subscribeChat(CHAT_GROUP);
        chatSubscriptions.push(close);
        const opening = Promise.withResolvers<ChatViewRow[]>();
        openMock.mockReturnValueOnce(opening.promise);
        const pending = receiveSealed(sealedRow);
        expect(openMock).toHaveBeenCalledExactlyOnceWith([sealedRow]);
        const old = useAppStore.getState();
        switch (kind) {
          case "auth": startNewSession(); break;
          case "group":
            old.removeGroup(CHAT_GROUP);
            useAppStore.setState({ groups: old.groups, groupOrder: old.groupOrder });
            break;
          case "membership":
            useAppStore.setState({ groups: { [CHAT_GROUP]: snapshotWith(CHAT_GROUP, [member(CHAT_GROUP, meUser, "invited")]) } });
            useAppStore.setState({ groups: old.groups });
            break;
          case "block":
            if (sender === null) throw new Error("expected sender fixture");
            old.applyUserBlocks([sender]);
            old.applyUserBlocks([]);
            break;
          case "thread":
            chatSubscriptions.pop()?.();
            openChat(CHAT_GROUP);
            break;
        }
        opening.resolve([verifiedRow]);
        await pending;
        const state = useAppStore.getState();
        expect(state.conversations).toEqual({});
        expect(state.groups[CHAT_GROUP]?.lastMessage).toBeNull();
        expect(state.groups[CHAT_GROUP]?.unreadCount).toBe(0);
      },
    );

    it("holds a sealed result if reconciliation started while the row was opening", async () => {
      seedGroup();
      openChat(CHAT_GROUP);
      const opening = Promise.withResolvers<ChatViewRow[]>();
      openMock.mockReturnValueOnce(opening.promise);
      const pending = receiveSealed(sealedRow);
      seedConversation("loading", null);
      vi.mocked(catchUpChat).mockClear();
      opening.resolve([verifiedRow]);
      await pending;

      expect(useAppStore.getState().conversations[CHAT_GROUP]?.messages).toEqual([]);
      expect(catchUpChat).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
      expect(loadGroup).not.toHaveBeenCalled();
    });

    it("merges a tombstone during catch-up and discards an older in-flight live copy", async () => {
      seedGroup();
      openChat(CHAT_GROUP);
      const opening = Promise.withResolvers<ChatViewRow[]>();
      openMock.mockReturnValueOnce(opening.promise);
      const pending = receiveSealed(sealedRow);
      seedConversation("loading", null);
      vi.mocked(catchUpChat).mockClear();

      await receiveSealed(sealedErasure);
      const erased = { ...chatIdentity, erased: true, content: null };
      expect(openMock).toHaveBeenCalledOnce();
      expect(useAppStore.getState().conversations[CHAT_GROUP]?.messages).toEqual([erased]);
      expect(catchUpChat).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
      useAppStore.getState().setConversationReconcile(CHAT_GROUP, "ready");
      opening.resolve([verifiedRow]);
      await pending;
      await receiveSealed(sealedRow);
      const state = useAppStore.getState();
      expect(state.conversations[CHAT_GROUP]?.messages).toEqual([erased]);
      expect(state.groups[CHAT_GROUP]?.lastMessage?.erased).toBe(true);
      expect(state.groups[CHAT_GROUP]?.unreadCount).toBe(0);
      expect(openMock).toHaveBeenCalledOnce();
    });

    it("patches the store from a user-topic room summary, tolerating the transport id", async () => {
      seedGroup();

      await userChannel(meUser.id).emit("assignment_room", { room: roomSummary, id: "transport-1" });

      expect(openListedRoomSummary).toHaveBeenCalledOnce();
      expect(useAppStore.getState().assignmentRoomSummaries[roomSummary.id]).toMatchObject({
        locked: false,
        id: roomSummary.id,
        revision: roomSummary.revision,
        title: "Bar do Zé",
      });
      expect(loadGroup).not.toHaveBeenCalled();
      expect(loadMyOpenRooms).not.toHaveBeenCalled();
    });

    it("drops malformed room payloads and summaries for groups not in state", async () => {
      seedGroup();
      const channel = userChannel(meUser.id);

      await channel.emit("assignment_room", { room: { ...roomSummary, revision: "4" } });
      await channel.emit("assignment_room", { room: roomSummary, extra: true });
      await channel.emit("assignment_room", { room: { ...roomSummary, groupId: uuid(2) } });
      await channel.emit("assignment_room", null);

      expect(useAppStore.getState().assignmentRoomSummaries).toEqual({});
    });

    it("ignores user-topic content once the signed-in account changed", async () => {
      seedGroup();
      openChat(CHAT_GROUP);
      joinUserTopic();
      const channel = userChannel(meUser.id);

      startNewSession();
      await emitChat(channel, chatPayload());
      await channel.emit("assignment_room", { room: roomSummary });

      expect(useAppStore.getState().conversations).toEqual({});
      expect(useAppStore.getState().assignmentRoomSummaries).toEqual({});
    });

    it("drops a room summary that finishes opening after the account changed", async () => {
      seedGroup();
      const opening = Promise.withResolvers<void>();
      vi.mocked(openListedRoomSummary).mockImplementationOnce(async (wire) => {
        await opening.promise;
        return sealedRoomSummaries.open(wire);
      });

      const pending = userChannel(meUser.id).emit("assignment_room", { room: roomSummary });
      startNewSession();
      opening.resolve();
      await pending;

      expect(useAppStore.getState().assignmentRoomSummaries).toEqual({});
    });

    it("refreshes group previews for a closed chat through chat_activity only", () => {
      seedGroup();
      joinUserTopic();
      const channel = groupChannel(CHAT_GROUP);

      channel.emit("chat_activity", { group_id: CHAT_GROUP });

      expect(loadGroup).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
      expect(useAppStore.getState().conversations).toEqual({});
    });

    it("reconciles active chats and refreshes rooms once per user-topic recovery", () => {
      seedGroup();
      openChat(CHAT_GROUP);
      expect(catchUpChat).toHaveBeenCalledTimes(1);
      const channel = userChannel(meUser.id);
      // The pass settle may fire a bootstrap, whose own rooms refresh is not
      // this test's subject.
      vi.mocked(catchUpStartUp).mockImplementation(async () => {});

      channel.emitStatus("SUBSCRIBED");
      expect(catchUpChat).toHaveBeenCalledTimes(2);
      expect(loadMyOpenRooms).toHaveBeenCalledTimes(1);

      channel.emitStatus("SUBSCRIBED");
      expect(catchUpChat).toHaveBeenCalledTimes(2);
      expect(loadMyOpenRooms).toHaveBeenCalledTimes(1);

      channel.emitStatus("CHANNEL_ERROR");
      channel.emitStatus("SUBSCRIBED");
      expect(catchUpChat).toHaveBeenCalledTimes(3);
      expect(catchUpChat).toHaveBeenLastCalledWith(CHAT_GROUP);
      expect(loadMyOpenRooms).toHaveBeenCalledTimes(2);
      expect(loadMyOpenRooms).toHaveBeenLastCalledWith();
    });

    it("reads the open chat again when only its group topic comes back", () => {
      seedGroup();
      joinUserTopic();
      openChat(CHAT_GROUP);
      vi.mocked(catchUpChat).mockClear();
      const channel = groupChannel(CHAT_GROUP);

      channel.emitStatus("CHANNEL_ERROR");
      expect(catchUpChat).not.toHaveBeenCalled();
      channel.emitStatus("SUBSCRIBED");

      expect(catchUpChat).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
    });

    it("leaves a closed chat alone when its group topic comes back", () => {
      seedGroup();
      joinUserTopic();
      vi.mocked(catchUpChat).mockClear();
      const channel = groupChannel(CHAT_GROUP);

      channel.emitStatus("CHANNEL_ERROR");
      channel.emitStatus("SUBSCRIBED");

      expect(catchUpChat).not.toHaveBeenCalled();
    });

    it("invalidates reconciliation only when the final subscriber closes", () => {
      seedGroup();
      const first = subscribeChat(CHAT_GROUP);
      const second = subscribeChat(CHAT_GROUP);

      first();
      expect(invalidateChatCatchUp).not.toHaveBeenCalled();

      second();
      expect(invalidateChatCatchUp).toHaveBeenCalledExactlyOnceWith(CHAT_GROUP);
    });
  });
});
