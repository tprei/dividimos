import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LedgerEvent } from "@/conversations/domain/message";
import { readSealedConversation } from "@/conversations/infrastructure/chat-rpc";
import type { SealedLedgerConversation } from "@/conversations/infrastructure/conversation-wire";
import type { GroupSnapshot } from "@/groups/domain/group";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Me } from "@/people/domain/person";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { catchUpChat, resetChatCatchUp } from "./catch-up-chat";
import { subscribeChat } from "./live-chat";
import { loadConversation } from "./load-conversation";

vi.mock("@/conversations/infrastructure/chat-rpc", () => ({ readSealedConversation: vi.fn() }));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: vi.fn(async () => undefined) }));

const ME: Me = {
  id: "user-me",
  handle: "me_user",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
  onboarded: true,
  notificationPreferences: {},
};

const GROUP: GroupSnapshot = {
  group: {
    id: "g1",
    kind: "group",
    name: "Rodízio de domingo",
    creatorId: ME.id,
    dmUserA: null,
    dmUserB: null,
    ledgerVersion: 1,
    createdAt: "2026-01-01T00:00:00Z",
  },
  dmState: "normal",
  dmCounterparty: null,
  members: [{ groupId: "g1", userId: ME.id, status: "accepted", invitedBy: null, acceptedAt: null, user: ME }],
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

const OLDER_PAGE = { messageBefore: null, eventBefore: { createdAt: "2026-01-02T10:00:02.000000Z", id: "2" } };

function event(id: number): LedgerEvent {
  return {
    id,
    groupId: "g1",
    actorId: "user-other",
    kind: "settlement_recorded",
    expenseId: null,
    settlementId: `s${id}`,
    subjectUserId: null,
    payload: {},
    createdAt: `2026-01-02T10:00:0${id}.000000Z`,
    actor: null,
    ledgerPosition: null,
  };
}

function page(ids: number[]): SealedLedgerConversation {
  return {
    messages: [],
    messageCursor: null,
    messagesComplete: true,
    events: ids.map(event),
    eventCursor: null,
    eventsComplete: true,
    readWatermark: null,
  };
}

function shownEvents(): number[] | undefined {
  return useAppStore.getState().conversations.g1?.events.map(({ id }) => id);
}

const read = vi.mocked(readSealedConversation);
let closeChat: () => void = () => undefined;

async function openChat(): Promise<void> {
  closeChat = subscribeChat("g1");
  await vi.advanceTimersByTimeAsync(0);
}

async function catchUp(): Promise<void> {
  catchUpChat("g1");
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  read.mockReset();
  resetChatCatchUp();
  startNewSession();
  useAppStore.getState().reset();
  useAppStore.setState({ me: ME, groups: { g1: GROUP } });
  useKeyStore.setState({ status: "ready" });
});

afterEach(() => {
  closeChat();
  vi.useRealTimers();
});

describe("an open chat that could not catch up", () => {
  it("still catches up when older messages are loaded before the retry", async () => {
    read.mockResolvedValueOnce(page([2])).mockRejectedValueOnce(new RequestError("network"));
    await openChat();
    await catchUp();
    read.mockResolvedValueOnce(page([1])).mockResolvedValueOnce(page([2, 3]));

    await loadConversation("g1", OLDER_PAGE);
    expect(shownEvents()).toEqual([1, 2]);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(shownEvents()).toEqual([1, 2, 3]);
  });

  it("waits longer after every retry that fails, and starts over once one works", async () => {
    read.mockResolvedValueOnce(page([1])).mockRejectedValue(new RequestError("network"));
    await openChat();
    await catchUp();
    expect(read).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(7_000);
    expect(read).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(7_999);
    expect(read).toHaveBeenCalledTimes(5);

    read.mockResolvedValueOnce(page([1, 2]));
    await vi.advanceTimersByTimeAsync(1);
    expect(shownEvents()).toEqual([1, 2]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(read).toHaveBeenCalledTimes(6);

    await catchUp();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(read).toHaveBeenCalledTimes(8);
  });

  it("stops trying once the chat is closed", async () => {
    read.mockResolvedValueOnce(page([1])).mockRejectedValue(new RequestError("network"));
    await openChat();
    await catchUp();

    closeChat();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(read).toHaveBeenCalledTimes(2);
  });

  it("leaves a first load that failed to the retry button on screen", async () => {
    read.mockRejectedValue(new RequestError("network"));
    await openChat();

    await vi.advanceTimersByTimeAsync(120_000);

    expect(read).toHaveBeenCalledTimes(1);
  });

  it("does not catch up because an older page failed", async () => {
    read.mockResolvedValueOnce(page([2])).mockRejectedValue(new RequestError("network"));
    await openChat();

    await expect(loadConversation("g1", OLDER_PAGE)).rejects.toMatchObject({ code: "network" });
    await vi.advanceTimersByTimeAsync(120_000);

    expect(read).toHaveBeenCalledTimes(2);
  });
});
