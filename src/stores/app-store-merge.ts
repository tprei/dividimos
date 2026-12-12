import { equalBytes } from "@/lib/e2ee/bytes";
import { isRecord } from "@/lib/ledger/decode-expense";
import type {
  ChatLastMessage,
  ChatMessage,
  Conversation,
  ExpenseDetail,
  ExpenseReadHealth,
  ExpenseSummary,
  ExpensePage,
  PageCursor,
  Group,
  GroupAvatar,
  GroupEvent,
  GroupLedgerMetadata,
  GroupSnapshot,
  GroupSpending,
  LedgerBootstrap,
} from "@/types/ledger";
import type { ConversationState, ExpenseListState } from "./app-store";
const emptyList: ExpenseListState = { ids: [], cursor: null, complete: false, total: null };

export type GroupMoney = Pick<
  GroupSnapshot,
  "balances" | "guests" | "formerGuests" | "settlements" | "recentExpenses" | "expenseCount" | "pairwiseEdges"
> & { spending: GroupSpending | null };

export const EMPTY_GROUP_MONEY: GroupMoney = {
  balances: [],
  guests: [],
  formerGuests: [],
  settlements: [],
  recentExpenses: [],
  expenseCount: 0,
  pairwiseEdges: [],
  spending: null,
};

/**
 * Group metadata whose sealed profile is open: `group.name` and `overview.avatar`
 * are the in-memory identity the store merges.
 */
export type OpenedGroupMetadata = Omit<GroupLedgerMetadata, "group" | "profile"> & {
  group: Group;
  overview: { avatar: GroupAvatar };
};

export type OpenedLedgerBootstrap = Omit<LedgerBootstrap, "groups"> & { groups: OpenedGroupMetadata[] };

/**
 * Joins structural metadata with a money projection. A former member stays
 * listed only while they carry a net, and an archived group reads as active
 * while the viewer carries one, as the server decided from its balances.
 */
export function groupSnapshotOf(input: {
  meta: OpenedGroupMetadata;
  money: GroupMoney;
  viewerId: string | null;
  moneyConfirmed: boolean;
}): GroupSnapshot {
  const { meta, money, viewerId, moneyConfirmed } = input;
  const withNet = new Set(money.balances.flatMap((row) => (row.kind === "user" ? [row.participantId] : [])));
  return {
    group: meta.group,
    dmCounterparty: meta.dmCounterparty,
    dmState: meta.dmState,
    members: meta.members,
    balances: money.balances,
    guests: money.guests,
    formerGuests: money.formerGuests,
    settlements: money.settlements,
    recentExpenses: money.recentExpenses,
    lastEventId: meta.lastEventId,
    unreadCount: meta.unreadCount,
    lastMessage: meta.lastMessage,
    lastActivityAt: meta.lastActivityAt,
    expenseCount: money.expenseCount,
    pairwiseEdges: money.pairwiseEdges,
    archivedAt: viewerId !== null && withNet.has(viewerId) ? null : meta.archivedAt,
    financialHistorySharedAt: meta.financialHistorySharedAt,
    formerMembers: moneyConfirmed
      ? meta.formerMembers.filter((profile) => withNet.has(profile.id))
      : meta.formerMembers,
    overview: { avatar: meta.overview.avatar, spending: money.spending },
  };
}

export function moneylessSnapshot(snapshot: GroupSnapshot): GroupSnapshot {
  return {
    ...snapshot,
    balances: [],
    guests: [],
    formerGuests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    pairwiseEdges: [],
    overview: snapshot.overview === undefined
      ? undefined
      : { avatar: snapshot.overview.avatar, spending: null },
  };
}

export const UNOPENED_GROUP_NAME = "Grupo";

/** Durable rows never hold the opened name or photo; bootstrap reopens the sealed profile. */
export function withoutOpenedIdentity(snapshot: GroupSnapshot): GroupSnapshot {
  return {
    ...snapshot,
    group: { ...snapshot.group, name: UNOPENED_GROUP_NAME },
    overview: snapshot.overview === undefined
      ? undefined
      : { ...snapshot.overview, avatar: { kind: "initials" } },
  };
}

export function metadataOfSnapshot(snapshot: GroupSnapshot): OpenedGroupMetadata {
  return {
    group: snapshot.group,
    dmCounterparty: snapshot.dmCounterparty,
    dmState: snapshot.dmState,
    members: snapshot.members,
    lastEventId: snapshot.lastEventId,
    unreadCount: snapshot.unreadCount,
    lastMessage: snapshot.lastMessage,
    lastActivityAt: snapshot.lastActivityAt,
    archivedAt: snapshot.archivedAt,
    financialHistorySharedAt: snapshot.financialHistorySharedAt,
    formerMembers: snapshot.formerMembers,
    overview: { avatar: snapshot.overview?.avatar ?? { kind: "initials" } },
  };
}

function sameMetadataValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left instanceof Uint8Array || right instanceof Uint8Array) {
    return left instanceof Uint8Array && right instanceof Uint8Array && equalBytes(left, right);
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => sameMetadataValue(value, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  for (const key in left) {
    if (Object.hasOwn(left, key) && (!Object.hasOwn(right, key) || !sameMetadataValue(left[key], right[key]))) {
      return false;
    }
  }
  for (const key in right) {
    if (Object.hasOwn(right, key) && !Object.hasOwn(left, key)) return false;
  }
  return true;
}

export function sameGroupMetadata(left: GroupSnapshot | undefined, right: GroupSnapshot | undefined): boolean {
  if (left === right) return true;
  return left !== undefined && right !== undefined
    && sameMetadataValue(metadataOfSnapshot(left), metadataOfSnapshot(right));
}

/** A chain verdict from an opened history holds until another version is recorded. */
export function mergeExpenseHealth(
  current: Record<string, ExpenseReadHealth>,
  incoming: Record<string, ExpenseReadHealth>,
): Record<string, ExpenseReadHealth> {
  const next = { ...current };
  for (const [expenseId, health] of Object.entries(incoming)) {
    const previous = current[expenseId];
    if (previous !== undefined && health.lastRecordedVersionNo < previous.lastRecordedVersionNo) continue;
    next[expenseId] =
      health.chainValid === null && previous?.lastRecordedVersionNo === health.lastRecordedVersionNo
        ? { ...health, chainValid: previous.chainValid }
        : health;
  }
  return next;
}

export function upsertSummaries(
  expenses: Record<string, ExpenseSummary>,
  summaries: ExpenseSummary[],
): Record<string, ExpenseSummary> {
  if (summaries.length === 0) return expenses;
  const next = { ...expenses };
  for (const summary of summaries) next[summary.id] = summary;
  return next;
}

function cursorFor(rows: readonly ExpenseSummary[]): PageCursor | null {
  const last = rows[rows.length - 1];
  return last === undefined ? null : { createdAt: last.createdAt, id: last.id };
}

/**
 * Seeds a group's list from a bootstrap snapshot. The snapshot carries no
 * server cursor or total, so the list stays incomplete with an unknown total
 * until a real page reports them.
 */
export function listFromSeed(
  existing: ExpenseListState | undefined,
  seed: ExpenseSummary[],
): ExpenseListState {
  const headIds = seed.map((row) => row.id);
  const head = new Set(headIds);
  const tailIds = (existing?.ids ?? []).filter((id) => !head.has(id));
  return {
    ids: [...headIds, ...tailIds],
    cursor: cursorFor(seed) ?? existing?.cursor ?? null,
    complete: existing?.complete ?? seed.length < 20,
    total: existing?.total ?? null,
  };
}

export function appendPage(
  existing: ExpenseListState | undefined,
  page: ExpensePage,
): ExpenseListState {
  const prev = existing ?? emptyList;
  const known = new Set(prev.ids);
  const fresh = page.expenses.filter((row) => !known.has(row.id)).map((row) => row.id);
  return {
    ids: [...prev.ids, ...fresh],
    // The server's own cursor and completeness, never inferred from the page.
    cursor: page.nextCursor,
    complete: page.complete,
    total: page.total,
  };
}

export function computeGroupOrder(groups: Record<string, GroupSnapshot>): string[] {
  return Object.keys(groups).sort((a, b) => {
    const at = groups[a]?.lastActivityAt ?? "";
    const bt = groups[b]?.lastActivityAt ?? "";
    if (at === bt) return a < b ? -1 : a > b ? 1 : 0;
    return at > bt ? -1 : 1;
  });
}

export function mergeActivity(
  existing: GroupEvent[],
  incoming: GroupEvent[],
): { items: GroupEvent[]; oldestId: number | null } {
  const byId = new Map<number, GroupEvent>();
  for (const row of [...existing, ...incoming]) byId.set(row.id, row);
  const items = [...byId.values()].sort((a, b) => b.id - a.id);
  return { items, oldestId: items.length > 0 ? (items[items.length - 1]?.id ?? null) : null };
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

export function mergeChatPreview(
  held: ChatLastMessage | null | undefined,
  incoming: ChatLastMessage | null,
): ChatLastMessage | null {
  if (
    held === null || held === undefined || incoming === null
    || held.senderId !== incoming.senderId || held.createdAt !== incoming.createdAt
  ) return incoming;
  if (held.erased) return held;
  return !incoming.erased && incoming.content === null && held.content !== null ? held : incoming;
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
  return incoming.length === 0 ? null : incoming[incoming.length - 1]!.id;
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

  // Each stream's cursor and completeness come from that stream's own response,
  // never inferred from the other stream. The read boundary advances only when
  // this response proves the unread range is loaded: it reaches the start of
  // history, or it holds the watermark row. The candidate comes from this
  // response's own rows, which the server returned contiguously. Merged rows
  // from earlier responses or broadcasts can sit beyond a gap.
  const watermarkInPage = envelope.messages.some((row) => row.id === watermarkId);
  const readable = newestIncomingAfter(mergeMessages([], envelope.messages), watermarkId, meId);
  const readableThroughMessageId =
    envelope.messagesComplete || watermarkInPage
      ? laterBoundary(messages, base.reconcile.readableThroughMessageId, readable)
      : base.reconcile.readableThroughMessageId;

  return {
    messages,
    events,
    messageCursor: envelope.messageCursor,
    messagesComplete: envelope.messagesComplete,
    eventCursor: envelope.eventCursor,
    eventsComplete: envelope.eventsComplete,
    readWatermark,
    reconcile: { ...base.reconcile, readableThroughMessageId },
  };
}

export function summaryFromDetail(detail: ExpenseDetail, meId: string | null): ExpenseSummary {
  const { expense, current, participants } = detail;
  // The server's expense summaries come from the active-only participant
  // view, so a deleted bill reports a zero share there; a detail fetched
  // after the participants fix would otherwise disagree and flip chat cards.
  const mine =
    meId === null || expense.status === "deleted"
      ? undefined
      : participants.find((p) => p.kind === "user" && p.user?.id === meId);
  return {
    id: expense.id,
    groupId: expense.groupId,
    creatorId: expense.creatorId,
    status: expense.status,
    occurredOn: expense.occurredOn,
    createdAt: expense.createdAt,
    versionNo: expense.currentVersionNo,
    title: current.title,
    merchantName: current.merchantName,
    expenseType: current.expenseType,
    totalCents: current.totalCents,
    myShareCents: mine?.shareCents ?? 0,
    myPaidCents: mine?.paidCents ?? 0,
    participantCount: participants.length,
  };
}

export function renameInLists(
  expenseLists: Record<string, ExpenseListState>,
  oldId: string,
  newId: string,
): Record<string, ExpenseListState> {
  let changed = false;
  const next: Record<string, ExpenseListState> = {};
  for (const [groupId, list] of Object.entries(expenseLists)) {
    if (list.ids.includes(oldId)) {
      changed = true;
      next[groupId] = { ...list, ids: list.ids.map((id) => (id === oldId ? newId : id)) };
    } else {
      next[groupId] = list;
    }
  }
  return changed ? next : expenseLists;
}

export function renameDetail(detail: ExpenseDetail, newId: string): ExpenseDetail {
  return {
    ...detail,
    expense: { ...detail.expense, id: newId },
    current: { ...detail.current, expenseId: newId },
    versions: detail.versions.map((version) => ({ ...version, expenseId: newId })),
  };
}
