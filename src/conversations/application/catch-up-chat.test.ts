import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "@/conversations/domain/message";
import type { ChatMessage } from "@/groups/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";
import { conversationState } from "@/conversations/domain/conversation-state";
import { loadGroup } from "@/groups/application/load-group";
import { loadConversation } from "@/conversations/application/load-conversation";
import { invalidateChatCatchUp, isMalformedHint, catchUpChat, resetChatCatchUp } from "./catch-up-chat";
import { startNewSession } from "@/shared/backend/session";

vi.mock("@/groups/application/load-group", () => ({
  loadGroup: vi.fn(async () => {}),
}));
vi.mock("@/conversations/application/load-conversation", () => ({
  loadConversation: vi.fn(),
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

function message(id: string, createdAt: string): ChatMessage {
  return {
    id,
    clientId: id,
    groupId: "g1",
    senderId: "user-other",
    content: "oi",
    erased: false,
    createdAt,
    sender: { id: "user-other", handle: "outro", name: "Outro", avatarUrl: null, isBot: false },
  };
}

function lockedMessage(id: string, createdAt: string): ChatMessage {
  return { ...message(id, createdAt), erased: false, content: null, status: "locked" };
}

function eventAt(id: number): Conversation["events"][number] {
  return {
    id,
    groupId: "g1",
    actorId: "user-other",
    kind: "expense_created",
    expenseId: "e1",
    settlementId: null,
    subjectUserId: null,
    payload: {},
    createdAt: "2026-01-02T10:00:00.000000Z",
    actor: null,
    expenseTitle: null,
  };
}

function page(overrides: Partial<Conversation> = {}): Conversation {
  return {
    messages: [],
    messageCursor: null,
    messagesComplete: true,
    events: [],
    eventCursor: null,
    eventsComplete: true,
    readWatermark: null,
    ...overrides,
  };
}

/** Applies pages the way the real loader does, so store state advances too. */
function respondWith(pages: Conversation[]): void {
  let call = 0;
  vi.mocked(loadConversation).mockImplementation(async (groupId, cursors) => {
    const result = pages[Math.min(call, pages.length - 1)] ?? page();
    call += 1;
    useAppStore
      .getState()
      .applyConversation(groupId, {
        kind: cursors === undefined ? "head" : "older",
        envelope: result,
      });
    return result;
  });
}

function viewerGroup(status: "accepted" | "invited"): GroupSnapshot {
  return {
    group: {
      id: "g1",
      kind: "group",
      name: "Churrasco",
      creatorId: ME.id,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [
      {
        groupId: "g1",
        userId: ME.id,
        status,
        invitedBy: null,
        acceptedAt: null,
        user: ME,
      },
    ],
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-01T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerGuests: [],
    formerMembers: [],
    financialHistorySharedAt: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetChatCatchUp();
  useAppStore.getState().reset();
  useAppStore.setState({ me: ME, groups: { g1: viewerGroup("accepted") } });
});

describe("catchUpChat", () => {
  it("walks past a full head page instead of assuming it is all history", async () => {
    useAppStore.setState({
      conversations: {
        g1: conversationState({ messages: [message("m1", "2026-01-01T10:00:00.000000Z")] }),
      },
    });
    respondWith([
      page({
        messages: [message("m50", "2026-01-02T10:00:00.000000Z")],
        messageCursor: { createdAt: "2026-01-02T10:00:00.000000Z", id: "m50" },
        messagesComplete: false,
      }),
      page({
        messages: [message("m1", "2026-01-01T10:00:00.000000Z")],
        messageCursor: null,
        messagesComplete: true,
      }),
    ]);

    catchUpChat("g1");
    await vi.waitFor(() => {
      expect(useAppStore.getState().conversations.g1?.reconcile.status).toBe("ready");
    });

    expect(loadConversation).toHaveBeenCalledTimes(2);
    expect(loadGroup).toHaveBeenCalledWith("g1");
    // The second call must page strictly older using the first page's cursor.
    expect(vi.mocked(loadConversation).mock.calls[1]?.[1]).toEqual({
      messageBefore: { createdAt: "2026-01-02T10:00:00.000000Z", id: "m50" },
      eventBefore: null,
    });
    expect(useAppStore.getState().conversations.g1?.messages).toHaveLength(2);
  });

  it("pages to the start of a chat whose only message arrived after a gap", async () => {
    const cursor = { createdAt: "2026-01-02T10:00:00.000000Z", id: "m31" };
    useAppStore.setState({
      conversations: { g1: conversationState({ messages: [message("m31", cursor.createdAt)], messagesComplete: true }) },
    });
    respondWith([
      page({
        messages: [message("m80", "2026-01-03T10:00:00.000000Z"), message("m31", cursor.createdAt)],
        messageCursor: cursor,
        messagesComplete: false,
      }),
      page({ messages: [message("m1", "2026-01-01T10:00:00.000000Z")] }),
    ]);

    catchUpChat("g1");
    await vi.waitFor(() => {
      expect(useAppStore.getState().conversations.g1?.reconcile.status).toBe("ready");
    });

    expect(useAppStore.getState().conversations.g1?.messages.map(({ id }) => id)).toEqual(["m1", "m31", "m80"]);
  });

  it("does not treat one exhausted stream as proof the other is complete", async () => {
    useAppStore.setState({
      conversations: {
        g1: conversationState({ messages: [message("m1", "2026-01-01T10:00:00.000000Z")] }),
      },
    });
    respondWith([
      page({
        messages: [message("m9", "2026-01-02T10:00:00.000000Z")],
        messageCursor: { createdAt: "2026-01-02T10:00:00.000000Z", id: "m9" },
        messagesComplete: false,
        eventsComplete: true,
      }),
      page({ messagesComplete: true, eventsComplete: true }),
    ]);

    catchUpChat("g1");
    await vi.waitFor(() => {
      expect(useAppStore.getState().conversations.g1?.reconcile.status).toBe("ready");
    });

    expect(loadConversation).toHaveBeenCalledTimes(2);
    expect(vi.mocked(loadConversation).mock.calls[1]?.[1]).toEqual({
      messageBefore: { createdAt: "2026-01-02T10:00:00.000000Z", id: "m9" },
      eventBefore: null,
    });
  });
  it("continues paging events when messages are already exhausted", async () => {
    useAppStore.setState({
      conversations: { g1: conversationState({ events: [eventAt(41)] }) },
    });
    respondWith([
      page({
        events: [eventAt(50)],
        messageCursor: null,
        messagesComplete: true,
        eventCursor: { createdAt: "2026-01-02T10:00:00.000000Z", id: "40" },
        eventsComplete: false,
      }),
      page(),
    ]);

    catchUpChat("g1");
    await vi.waitFor(() => {
      expect(useAppStore.getState().conversations.g1?.reconcile.status).toBe("ready");
    });

    expect(loadConversation).toHaveBeenCalledTimes(2);
    expect(vi.mocked(loadConversation).mock.calls[1]?.[1]).toEqual({
      messageBefore: null,
      eventBefore: { createdAt: "2026-01-02T10:00:00.000000Z", id: "40" },
    });
  });

  it("retries when another conversation read supersedes its head page", async () => {
    const superseded = Promise.withResolvers<Conversation | null>();
    const recovered = message("m1", "2026-01-02T10:00:00.000000Z");
    respondWith([page({ messages: [recovered] })]);
    vi.mocked(loadConversation).mockReturnValueOnce(superseded.promise);

    catchUpChat("g1");
    superseded.resolve(null);

    await vi.waitFor(() => {
      expect(useAppStore.getState().conversations.g1?.reconcile.status).toBe("ready");
    });
    expect(useAppStore.getState().conversations.g1?.messages).toEqual([recovered]);
    expect(loadConversation).toHaveBeenCalledTimes(2);
  });

  it("keeps prior rows and cursors when a page fails", async () => {
    useAppStore.setState({
      conversations: {
        g1: conversationState({
          messages: [message("m1", "2026-01-02T10:00:00.000000Z")],
          messageCursor: { createdAt: "2026-01-02T10:00:00.000000Z", id: "m1" },
        }),
      },
    });
    vi.mocked(loadConversation).mockRejectedValue(new Error("offline"));

    catchUpChat("g1");
    await vi.waitFor(() => {
      expect(useAppStore.getState().conversations.g1?.reconcile.status).toBe("error");
    });

    const conversation = useAppStore.getState().conversations.g1;
    expect(conversation?.messages).toHaveLength(1);
    expect(conversation?.messageCursor?.id).toBe("m1");
    expect(conversation?.reconcile.readableThroughMessageId).toBeNull();
  });

  it("cannot publish after the account changed", async () => {
    const gate = Promise.withResolvers<Conversation>();
    vi.mocked(loadConversation).mockReturnValue(gate.promise);

    catchUpChat("g1");
    startNewSession();
    gate.resolve(page({ messages: [message("m1", "2026-01-02T10:00:00.000000Z")] }));
    await gate.promise;

    expect(useAppStore.getState().conversations.g1).toBeUndefined();
  });

  it("cannot publish after its subscription was invalidated", async () => {
    const gate = Promise.withResolvers<Conversation>();
    vi.mocked(loadConversation).mockReturnValue(gate.promise);

    catchUpChat("g1");
    invalidateChatCatchUp("g1");
    gate.resolve(page());
    await gate.promise;

    expect(useAppStore.getState().conversations.g1?.reconcile.status).not.toBe("ready");
  });

  it("coalesces repeated hints into one run plus a single follow-up", async () => {
    const gate = Promise.withResolvers<Conversation>();
    vi.mocked(loadConversation).mockReturnValueOnce(gate.promise);

    catchUpChat("g1");
    catchUpChat("g1");
    catchUpChat("g1");
    expect(loadConversation).toHaveBeenCalledTimes(1);

    respondWith([page()]);
    gate.resolve(page());
    await vi.waitFor(() => {
      expect(loadConversation).toHaveBeenCalledTimes(2);
    });
  });

  it("settles a fresh open on its first page when there is no read watermark", async () => {
    respondWith([
      page({
        messages: [message("m50", "2026-01-02T10:00:00.000000Z")],
        messageCursor: { createdAt: "2026-01-02T10:00:00.000000Z", id: "m50" },
        messagesComplete: false,
      }),
      page(),
    ]);

    catchUpChat("g1");
    await vi.waitFor(() => {
      expect(useAppStore.getState().conversations.g1?.reconcile.status).toBe("ready");
    });

    expect(loadConversation).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().conversations.g1?.messages).toHaveLength(1);
  });

  it("stops a fresh open at its read watermark instead of walking to the start", async () => {
    const readWatermark = { lastReadAt: "2026-01-03T10:00:00.000000Z", lastReadMessageId: "m20" };
    respondWith([
      page({
        messages: [message("m50", "2026-01-02T10:00:00.000000Z")],
        messageCursor: { createdAt: "2026-01-02T10:00:00.000000Z", id: "m50" },
        messagesComplete: false,
        readWatermark,
      }),
      page({
        messages: [message("m20", "2026-01-01T10:00:00.000000Z")],
        messageCursor: { createdAt: "2026-01-01T10:00:00.000000Z", id: "m20" },
        messagesComplete: false,
        readWatermark,
      }),
      page(),
    ]);

    catchUpChat("g1");
    await vi.waitFor(() => {
      expect(useAppStore.getState().conversations.g1?.reconcile.status).toBe("ready");
    });

    expect(loadConversation).toHaveBeenCalledTimes(2);
  });

  it("restores locked history by walking back only to the oldest row it holds", async () => {
    useAppStore.setState({
      conversations: {
        g1: conversationState({
          messages: [
            lockedMessage("m1", "2026-01-01T10:00:00.000000Z"),
            message("m100", "2026-01-03T10:00:00.000000Z"),
          ],
        }),
      },
    });
    respondWith([
      page({
        messages: [message("m100", "2026-01-03T10:00:00.000000Z")],
        messageCursor: { createdAt: "2026-01-03T10:00:00.000000Z", id: "m100" },
        messagesComplete: false,
      }),
      page({
        messages: [message("m1", "2026-01-01T10:00:00.000000Z")],
        messageCursor: { createdAt: "2026-01-01T10:00:00.000000Z", id: "m1" },
        messagesComplete: false,
      }),
      page(),
    ]);

    catchUpChat("g1");
    await vi.waitFor(() => {
      expect(useAppStore.getState().conversations.g1?.reconcile.status).toBe("ready");
    });

    expect(loadConversation).toHaveBeenCalledTimes(2);
    const restored = useAppStore.getState().conversations.g1?.messages.find(({ id }) => id === "m1");
    expect(restored).toMatchObject({ content: "oi" });
    expect(restored).not.toHaveProperty("status");
  });

  it("holds back the history of a chat the viewer has only been invited to", async () => {
    useAppStore.setState({ groups: { g1: viewerGroup("invited") } });
    respondWith([page({ messages: [message("m1", "2026-01-01T10:00:00.000000Z")] })]);

    catchUpChat("g1");
    expect(loadConversation).not.toHaveBeenCalled();

    useAppStore.setState({ groups: { g1: viewerGroup("accepted") } });
    catchUpChat("g1");
    await vi.waitFor(() => {
      expect(useAppStore.getState().conversations.g1?.reconcile.status).toBe("ready");
    });
    expect(useAppStore.getState().conversations.g1?.messages).toEqual([
      message("m1", "2026-01-01T10:00:00.000000Z"),
    ]);
  });
});

describe("isMalformedHint", () => {
  it("flags a broadcast older than the known history but not one inside it", () => {
    useAppStore.setState({
      conversations: {
        g1: conversationState({
          messages: [message("m5", "2026-01-02T10:00:00.000000Z")],
          messagesComplete: false,
        }),
      },
    });

    expect(isMalformedHint("g1", "2026-01-01T10:00:00.000000Z")).toBe(true);
    expect(isMalformedHint("g1", "2026-01-03T10:00:00.000000Z")).toBe(false);
  });

  it("never flags when the history is already complete", () => {
    useAppStore.setState({
      conversations: {
        g1: conversationState({
          messages: [message("m5", "2026-01-02T10:00:00.000000Z")],
          messagesComplete: true,
        }),
      },
    });

    expect(isMalformedHint("g1", "2026-01-01T10:00:00.000000Z")).toBe(false);
  });
});
