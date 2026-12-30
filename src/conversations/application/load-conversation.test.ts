import { beforeEach, describe, expect, it, vi } from "vitest";
import { conversationState } from "@/conversations/domain/conversation-state";
import type { LedgerEvent } from "@/conversations/domain/message";
import { readSealedConversation } from "@/conversations/infrastructure/chat-rpc";
import type { SealedLedgerConversation } from "@/conversations/infrastructure/conversation-wire";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Me } from "@/people/domain/person";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { conversationReadKey } from "@/store/read-keys";
import { loadConversation, loadNewEvents } from "./load-conversation";

vi.mock("@/conversations/infrastructure/chat-rpc", () => ({ readSealedConversation: vi.fn() }));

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

function event(id: number, kind: LedgerEvent["kind"]): LedgerEvent {
  return {
    id,
    groupId: "g1",
    actorId: "user-other",
    kind,
    expenseId: null,
    settlementId: "s1",
    subjectUserId: null,
    payload: {},
    createdAt: `2026-01-02T10:00:0${id}.000000Z`,
    actor: null,
    ledgerPosition: null,
  };
}

function page(events: LedgerEvent[]): SealedLedgerConversation {
  return {
    messages: [],
    messageCursor: null,
    messagesComplete: true,
    events,
    eventCursor: null,
    eventsComplete: true,
    readWatermark: null,
  };
}

const recorded = event(1, "settlement_recorded");
const voided = event(2, "settlement_voided");

function shownKinds(): string[] | undefined {
  return useAppStore.getState().conversations.g1?.events.map(({ kind }) => kind);
}

beforeEach(() => {
  vi.mocked(readSealedConversation).mockReset();
  startNewSession();
  useAppStore.getState().reset();
  useAppStore.setState({ me: ME });
  useKeyStore.setState({ status: "ready" });
});

describe("loadNewEvents", () => {
  it("adds the new event to a chat where nobody has written a message", async () => {
    vi.mocked(readSealedConversation)
      .mockResolvedValueOnce(page([recorded]))
      .mockResolvedValueOnce(page([recorded, voided]));
    await loadConversation("g1");

    loadNewEvents("g1");

    await vi.waitFor(() => expect(shownKinds()).toEqual(["settlement_recorded", "settlement_voided"]));
  });

  it("adds the first event to a chat that loaded empty", async () => {
    vi.mocked(readSealedConversation)
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([recorded]));
    await loadConversation("g1");

    loadNewEvents("g1");

    await vi.waitFor(() => expect(shownKinds()).toEqual(["settlement_recorded"]));
  });

  it("reads nothing for a chat that start-up listed but nobody opened", () => {
    useAppStore.setState({ conversations: { g1: conversationState() } });

    loadNewEvents("g1");

    expect(readSealedConversation).not.toHaveBeenCalled();
  });

  it("keeps the events it shows when the read fails", async () => {
    vi.mocked(readSealedConversation)
      .mockResolvedValueOnce(page([recorded]))
      .mockRejectedValueOnce(new RequestError("network"));
    await loadConversation("g1");

    loadNewEvents("g1");

    await vi.waitFor(() =>
      expect(useAppStore.getState().reads[conversationReadKey("g1")]).toEqual({ status: "error", code: "network" }),
    );
    expect(shownKinds()).toEqual(["settlement_recorded"]);
  });
});
