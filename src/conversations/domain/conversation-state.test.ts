import { expect, it } from "vitest";
import type { Conversation } from "@/conversations/domain/message";
import type { ChatMessage } from "@/groups/domain/message";
import { conversationState, mergeConversation } from "@/conversations/domain/conversation-state";
import { chatMessage, wholeConversation } from "@/test/conversation-fixtures";

const bob = { id: "bob", handle: "bob", name: "Bob", avatarUrl: null, isBot: false };

function message(index: number): ChatMessage {
  return chatMessage({
    id: `m${index}`,
    clientId: `c${index}`,
    groupId: "trip",
    content: `message ${index}`,
    createdAt: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
    sender: bob,
  });
}

function page(overrides: Partial<Conversation>): Conversation {
  return wholeConversation({
    messages: [],
    messageCursor: null,
    messagesComplete: false,
    eventsComplete: false,
    ...overrides,
  });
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

it.each(["head", "older"] as const)(
  "stays at the start of history when a %s read brings the newest rows again",
  (kind) => {
    const existing = conversationState({
      messages: Array.from({ length: 60 }, (_, index) => message(index + 1)),
      messagesComplete: true,
    });
    const newest = page({
      messages: Array.from({ length: 50 }, (_, index) => message(index + 12)),
      messageCursor: { id: "m12", createdAt: message(12).createdAt },
    });

    const state = mergeConversation(existing, { kind, envelope: newest }, "alice");

    expect(state.messages).toHaveLength(61);
    expect(state).toMatchObject({ messageCursor: null, messagesComplete: true });
  },
);

it("stays halfway down a longer history when a head read brings the newest rows again", () => {
  const cursor = { id: "m101", createdAt: message(101).createdAt };
  const existing = conversationState({
    messages: Array.from({ length: 100 }, (_, index) => message(index + 101)),
    messageCursor: cursor,
  });
  const newest = page({
    messages: Array.from({ length: 50 }, (_, index) => message(index + 151)),
    messageCursor: { id: "m151", createdAt: message(151).createdAt },
  });

  const state = mergeConversation(existing, { kind: "head", envelope: newest }, "alice");

  expect(state).toMatchObject({ messageCursor: cursor, messagesComplete: false });
});

it("pages down from the newest rows when a gap separates them from the loaded history", () => {
  const cursor = { id: "m81", createdAt: message(81).createdAt };
  const existing = conversationState({
    messages: Array.from({ length: 50 }, (_, index) => message(index + 1)),
    messagesComplete: true,
  });
  const head = page({ messages: Array.from({ length: 50 }, (_, index) => message(index + 81)), messageCursor: cursor });

  const state = mergeConversation(existing, { kind: "head", envelope: head }, "alice");

  expect(state).toMatchObject({ messageCursor: cursor, messagesComplete: false });
});

it("moves past a page that ends in a row that arrived early", () => {
  const cursor = { id: "m11", createdAt: message(11).createdAt };
  const existing = conversationState({
    messages: [message(11), ...Array.from({ length: 50 }, (_, index) => message(index + 61))],
    messageCursor: { id: "m61", createdAt: message(61).createdAt },
  });
  const older = page({
    messages: Array.from({ length: 50 }, (_, index) => message(index + 11)),
    messageCursor: cursor,
  });

  const state = mergeConversation(existing, { kind: "older", envelope: older }, "alice");

  expect(state).toMatchObject({ messageCursor: cursor, messagesComplete: false });
});

it("pages down from the first page when only live rows were held", () => {
  const cursor = { id: "m51", createdAt: message(51).createdAt };
  const existing = conversationState({ messages: Array.from({ length: 50 }, (_, index) => message(index + 51)) });
  const head = page({ messages: Array.from({ length: 50 }, (_, index) => message(index + 51)), messageCursor: cursor });

  const state = mergeConversation(existing, { kind: "head", envelope: head }, "alice");

  expect(state).toMatchObject({ messageCursor: cursor, messagesComplete: false });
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
