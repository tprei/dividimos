import { expect, it } from "vitest";
import type { Conversation } from "@/conversations/domain/message";
import type { ChatMessage } from "@/groups/domain/message";
import { conversationState, mergeConversation } from "@/conversations/domain/conversation-state";

const bob = { id: "bob", handle: "bob", name: "Bob", avatarUrl: null, isBot: false };

function message(index: number): ChatMessage {
  return {
    id: `m${index}`,
    clientId: `c${index}`,
    groupId: "trip",
    senderId: bob.id,
    content: `message ${index}`,
    erased: false,
    createdAt: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
    sender: bob,
  };
}

function page(overrides: Partial<Conversation>): Conversation {
  return {
    messages: [],
    messageCursor: null,
    messagesComplete: false,
    events: [],
    eventCursor: null,
    eventsComplete: false,
    readWatermark: null,
    ...overrides,
  };
}

it("keeps the read boundary behind a gap when a head page misses the watermark", () => {
  const existing = conversationState({
    messages: Array.from({ length: 50 }, (_, index) => message(index + 1)),
    readWatermark: { lastReadAt: message(40).createdAt, lastReadMessageId: "m40" },
  });
  const head = page({ messages: Array.from({ length: 50 }, (_, index) => message(index + 81)) });

  const state = mergeConversation(existing, { kind: "head", envelope: head }, "alice");

  expect(state.reconcile.readableThroughMessageId).toBeNull();
});

it("advances the boundary to the newest incoming row of a page that holds the watermark", () => {
  const head = page({
    messages: Array.from({ length: 50 }, (_, index) => message(index + 1)),
    readWatermark: { lastReadAt: message(40).createdAt, lastReadMessageId: "m40" },
  });

  const state = mergeConversation(conversationState(), { kind: "head", envelope: head }, "alice");

  expect(state.reconcile.readableThroughMessageId).toBe("m50");
});

it("advances through a page that reaches the start of history", () => {
  const head = page({
    messages: Array.from({ length: 3 }, (_, index) => message(index + 1)),
    messagesComplete: true,
  });

  const state = mergeConversation(conversationState(), { kind: "head", envelope: head }, "alice");

  expect(state.reconcile.readableThroughMessageId).toBe("m3");
});

it("does not move the boundary past a gap that an older page leaves behind", () => {
  const existing = conversationState({
    messages: [...Array.from({ length: 100 }, (_, index) => message(index + 1)), message(102)],
    readWatermark: { lastReadAt: message(50).createdAt, lastReadMessageId: "m50" },
    reconcile: { status: "ready", readableThroughMessageId: "m100" },
  });
  const older = page({
    messages: Array.from({ length: 11 }, (_, index) => message(index + 45)),
    readWatermark: { lastReadAt: message(50).createdAt, lastReadMessageId: "m50" },
  });

  const state = mergeConversation(existing, { kind: "older", envelope: older }, "alice");

  expect(state.reconcile.readableThroughMessageId).toBe("m100");
});

it("leaves the boundary to reconciliation when a live row arrives", () => {
  const existing = conversationState({
    messages: Array.from({ length: 100 }, (_, index) => message(index + 1)),
    reconcile: { status: "ready", readableThroughMessageId: "m100" },
  });

  const state = mergeConversation(existing, { kind: "broadcast", messages: [message(101)], events: [] }, "alice");

  expect(state.messages).toHaveLength(101);
  expect(state.reconcile.readableThroughMessageId).toBe("m100");
});
