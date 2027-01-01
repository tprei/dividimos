import { describe, expect, it } from "vitest";
import { isHistoryPending } from "@/conversations/domain/chat-history";
import type { ConversationState } from "@/conversations/domain/conversation-state";
import type { ChatMessage } from "@/groups/domain/message";
import type { Person } from "@/people/domain/person";
import { person } from "@/test/store-fixtures";
import { chatMessage, loadedConversation } from "@/test/conversation-fixtures";

describe("isHistoryPending", () => {
  const sender: Person = person({ id: "user-other", name: "Bob Silva" });
  const message: ChatMessage = chatMessage({
    id: "msg-1",
    clientId: "client-1",
    groupId: "dm-1",
    content: "Oi",
    sender,
  });
  const chatWith = (
    status: ConversationState["reconcile"]["status"],
    messages: ChatMessage[] = [],
  ): ConversationState => loadedConversation({ messages, reconcile: { status, readableThroughMessageId: null } });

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
