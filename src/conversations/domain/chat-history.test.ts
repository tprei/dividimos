import { describe, expect, it } from "vitest";
import { isHistoryPending } from "@/conversations/domain/chat-history";
import type { ConversationState } from "@/conversations/domain/conversation-state";
import type { ChatMessage } from "@/conversations/domain/message";
import type { UserProfile } from "@/people/domain/person";

describe("isHistoryPending", () => {
  const sender: UserProfile = {
    id: "user-other",
    handle: "bob",
    name: "Bob Silva",
    avatarUrl: null,
    isBot: false,
  };
  const message: ChatMessage = {
    id: "msg-1",
    clientId: "client-1",
    groupId: "dm-1",
    senderId: sender.id,
    content: "Oi",
    erased: false,
    createdAt: "2026-01-01T10:00:00Z",
    sender,
  };
  const chatWith = (
    status: ConversationState["reconcile"]["status"],
    messages: ChatMessage[] = [],
  ): ConversationState => ({
    messages,
    events: [],
    messageCursor: null,
    messagesComplete: true,
    eventCursor: null,
    eventsComplete: true,
    readWatermark: null,
    reconcile: { status, readableThroughMessageId: null },
  });

  const unreadChat = (
    status: ConversationState["reconcile"]["status"],
    messages: ChatMessage[] = [],
  ): ConversationState => ({ ...chatWith(status, messages), messagesComplete: false, eventsComplete: false });

  it("is pending before any history has been read", () => {
    expect(isHistoryPending(undefined, { status: "idle" })).toBe(true);
  });

  it("is pending while the first read is in flight", () => {
    expect(isHistoryPending(undefined, { status: "loading" })).toBe(true);
  });

  it("is pending while the first reconcile of an empty chat runs", () => {
    expect(isHistoryPending(unreadChat("loading"), { status: "idle" })).toBe(true);
  });

  it("is settled once an empty history has loaded", () => {
    expect(isHistoryPending(chatWith("ready"), { status: "ready" })).toBe(false);
  });

  it("is settled when the history read failed, so the error can show", () => {
    expect(isHistoryPending(undefined, { status: "error", code: "network" })).toBe(false);
    expect(isHistoryPending(unreadChat("error"), { status: "idle" })).toBe(false);
  });

  it("is settled while a chat whose whole history is known reads again", () => {
    expect(isHistoryPending(chatWith("loading"), { status: "loading" })).toBe(false);
  });

  it("is still pending when the only row is the one just sent", () => {
    expect(isHistoryPending(unreadChat("loading", [message]), { status: "loading" })).toBe(true);
  });
});
