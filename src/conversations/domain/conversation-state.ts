import type { GroupEvent, ConversationReadWatermark, Conversation } from "@/conversations/domain/message";
import type { ChatMessage } from "@/groups/domain/message";
import type { PageCursor } from "@/shared/kernel/page";

export interface ConversationReconcileState {
  status: "idle" | "loading" | "ready" | "error";
  /**
   * Newest incoming message id such that every incoming message at or before
   * it is known contiguously. Acknowledgement may never move past this.
   */
  readableThroughMessageId: string | null;
}

export interface ConversationState {
  messages: ChatMessage[];
  events: GroupEvent[];
  messageCursor: PageCursor | null;
  messagesComplete: boolean;
  eventCursor: PageCursor | null;
  eventsComplete: boolean;
  readWatermark: ConversationReadWatermark | null;
  reconcile: ConversationReconcileState;
}

function compareRows<T extends { createdAt: string; id: string }>(a: T, b: T): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

function byCreatedAtAsc<T extends { createdAt: string }>(a: T, b: T): number {
  if (a.createdAt < b.createdAt) return -1;
  if (a.createdAt > b.createdAt) return 1;
  return 0;
}

function mergeMessage(held: ChatMessage, row: ChatMessage): ChatMessage {
  if (held.erased && !row.erased) return held;
  // A provisional row uses its clientId as id; anything else is server truth.
  const heldIsProvisional = held.id === held.clientId;
  if (!heldIsProvisional && row.id === row.clientId) return held;
  if (!row.erased && row.content === null && held.content !== null) {
    return heldIsProvisional ? { ...held, id: row.id, createdAt: row.createdAt } : held;
  }
  return row;
}

/**
 * The one identity reducer for chat rows, shared by sends, head snapshots,
 * broadcasts and older pages. An optimistic row carries its clientId as its
 * id until the server acknowledges it, so rows are keyed by clientId and the
 * authoritative server row always replaces the provisional one.
 */
function mergeMessages(
  existing: readonly ChatMessage[],
  incoming: readonly ChatMessage[],
): ChatMessage[] {
  const byClientId = new Map<string, ChatMessage>();
  for (const row of existing) byClientId.set(row.clientId, row);
  for (const row of incoming) {
    const held = byClientId.get(row.clientId);
    byClientId.set(row.clientId, held === undefined ? row : mergeMessage(held, row));
  }

  const seenIds = new Set<string>();
  const unique: ChatMessage[] = [];
  for (const row of byClientId.values()) {
    if (seenIds.has(row.id)) continue;
    seenIds.add(row.id);
    unique.push(row);
  }
  return unique.sort(compareRows);
}

function dedupeEvents(rows: GroupEvent[]): GroupEvent[] {
  const byId = new Map<number, GroupEvent>();
  for (const row of rows) byId.set(row.id, row);
  return [...byId.values()].sort(byCreatedAtAsc);
}

/** Rows the caller did not send, ordered oldest first. */
function incomingMessages(messages: readonly ChatMessage[], meId: string | null): ChatMessage[] {
  return meId === null ? [] : messages.filter((row) => row.senderId !== meId);
}

/** The newest incoming message after the read watermark, in merged order. Without a watermark in the list, every incoming message counts. */
function newestIncomingAfter(
  messages: readonly ChatMessage[],
  watermarkId: string | null,
  meId: string | null,
): string | null {
  const start = watermarkId === null ? -1 : messages.findIndex((row) => row.id === watermarkId);
  const incoming = incomingMessages(messages.slice(start + 1), meId);
  return incoming.length === 0 ? null : incoming[incoming.length - 1].id;
}

/** The later of two boundaries in merged order, so the boundary never moves backward. */
function laterBoundary(
  messages: readonly ChatMessage[],
  current: string | null,
  candidate: string | null,
): string | null {
  if (candidate === null) return current;
  const position = (id: string | null) => messages.findIndex((row) => row.id === id);
  return position(candidate) > position(current) ? candidate : current;
}

interface PagedStream {
  cursor: PageCursor | null;
  complete: boolean;
}

/** A page that ends in rows already held, above where paging got to, leaves the stream there. */
function streamAfterPage(held: PagedStream, page: PagedStream, oldestRowHeld: boolean): PagedStream {
  if (page.cursor === null || !oldestRowHeld) return page;
  const pagedDeeper = held.complete || (held.cursor !== null && held.cursor.createdAt < page.cursor.createdAt);
  return pagedDeeper ? held : page;
}

export type ConversationMerge =
  | { kind: "head"; envelope: Conversation }
  | { kind: "older"; envelope: Conversation }
  | { kind: "broadcast"; messages: ChatMessage[]; events: GroupEvent[] };

const IDLE_RECONCILE: ConversationState["reconcile"] = {
  status: "idle",
  readableThroughMessageId: null,
};

/** Builds a conversation slice, defaulting to "nothing proven known yet". */
export function conversationState(
  overrides: Partial<ConversationState> = {},
): ConversationState {
  return {
    messages: [],
    events: [],
    messageCursor: null,
    messagesComplete: false,
    eventCursor: null,
    eventsComplete: false,
    readWatermark: null,
    reconcile: IDLE_RECONCILE,
    ...overrides,
  };
}

export function mergeConversation(
  existing: ConversationState | undefined,
  merge: ConversationMerge,
  meId: string | null,
): ConversationState {
  const base: ConversationState = existing ?? {
    messages: [],
    events: [],
    messageCursor: null,
    messagesComplete: false,
    eventCursor: null,
    eventsComplete: false,
    readWatermark: null,
    reconcile: IDLE_RECONCILE,
  };

  if (merge.kind === "broadcast") {
    // A live row never proves anything about history: cursors, completeness and
    // the read boundary stay as they were. Reconciliation advances them.
    const messages = mergeMessages(base.messages, merge.messages);
    const events = dedupeEvents([...base.events, ...merge.events]);
    return { ...base, messages, events };
  }

  const { envelope } = merge;
  const messages = mergeMessages(base.messages, envelope.messages);
  const events = dedupeEvents([...base.events, ...envelope.events]);
  const readWatermark = envelope.readWatermark ?? base.readWatermark;
  const watermarkId = readWatermark?.lastReadMessageId ?? null;

  // Each stream's cursor and completeness come from that stream's own rows,
  // never inferred from the other stream: a request without a stream's cursor
  // brings its newest page again. The read boundary advances only when
  // this response proves the unread range is loaded: it reaches the start of
  // history, or it holds the watermark row. The candidate comes from this
  // response's own rows, which the server returned contiguously. Merged rows
  // from earlier responses or broadcasts can sit beyond a gap.
  const pageMessages = mergeMessages([], envelope.messages);
  const pageEvents = dedupeEvents(envelope.events);
  const messageStream = streamAfterPage(
    { cursor: base.messageCursor, complete: base.messagesComplete },
    { cursor: envelope.messageCursor, complete: envelope.messagesComplete },
    base.messages.some(({ id }) => id === pageMessages[0]?.id),
  );
  const eventStream = streamAfterPage(
    { cursor: base.eventCursor, complete: base.eventsComplete },
    { cursor: envelope.eventCursor, complete: envelope.eventsComplete },
    base.events.some(({ id }) => id === pageEvents[0]?.id),
  );
  const watermarkInPage = envelope.messages.some((row) => row.id === watermarkId);
  const readable = newestIncomingAfter(pageMessages, watermarkId, meId);
  const readableThroughMessageId =
    envelope.messagesComplete || watermarkInPage
      ? laterBoundary(messages, base.reconcile.readableThroughMessageId, readable)
      : base.reconcile.readableThroughMessageId;

  return {
    messages,
    events,
    messageCursor: messageStream.cursor,
    messagesComplete: messageStream.complete,
    eventCursor: eventStream.cursor,
    eventsComplete: eventStream.complete,
    readWatermark,
    reconcile: { ...base.reconcile, readableThroughMessageId },
  };
}
