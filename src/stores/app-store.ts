"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { createIdbStorage } from "@/lib/idb-storage";
import { getSupabaseStorageNamespace } from "@/lib/supabase/client";
import { type LedgerErrorCode } from "@/lib/sync/errors";
import type {
  AssignmentRoomExpenseMetadata,
  ExpenseContext,
} from "@/lib/ledger/decode-assignment-room";
import type {
  AssignmentRoomAccess,
  AssignmentRoomAccessEntry,
  AssignmentRoomSummary,
  HostedAssignmentRoom,
  OpenAssignmentRoom,
} from "@/types/assignment-room";
import type {
  Bootstrap,
  ChargePage,
  ExpensePage,
  PageCursor,
  ChatMessage,
  ConversationReadWatermark,
  ExpenseDetail,
  ExpenseReadHealth,
  ExpenseSummary,
  GroupEvent,
  GroupLedgerMetadata,
  GroupSnapshot,
  LedgerBootstrap,
  LedgerReadStatus,
  Me,
  OwnPixStatus,
  Settlement,
  SharedSpending,
  Transfer,
  UserProfile,
  VendorCharge,
} from "@/types/ledger";
import {
  appendPage,
  computeGroupOrder,
  type ConversationMerge,
  conversationState,
  EMPTY_GROUP_MONEY,
  groupSnapshotOf,
  listFromSeed,
  mergeActivity,
  mergeConversation,
  mergeExpenseHealth,
  moneylessSnapshot,
  renameDetail,
  renameInLists,
  summaryFromDetail,
  upsertSummaries,
} from "./app-store-merge";

const STORAGE_NAMESPACE = getSupabaseStorageNamespace();

// Parent (plaintext) snapshots count as ready until the encrypted switch; encrypted reads publish their own status.
const PARENT_READY: LedgerReadStatus = { kind: "ready", lastSeq: 0 };

export interface ExpenseListState {
  ids: string[];
  /** Strict boundary for the next older page; null when there is none. */
  cursor: PageCursor | null;
  complete: boolean;
  /** Server count over the whole scope; null until a page reported it. */
  total: number | null;
}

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

export interface MyDebts {
  groupId: string;
  owes: Transfer[];
  owed: Transfer[];
}

/**
 * Lifecycle of one resource read. An error carries its code so screens can
 * explain the failure instead of rendering an empty or settled state.
 */
export type ResourceReadState =
  | { status: "idle" | "loading" | "ready" }
  | { status: "error"; code: LedgerErrorCode };

export const groupReadKey = (groupId: string) => `group:${groupId}`;
export const openAssignmentRoomsReadKey = (groupId: string) =>
  `openAssignmentRooms:${groupId}`;
export const expenseReadKey = (expenseId: string) => `expense:${expenseId}`;
export const conversationReadKey = (groupId: string) => `conversation:${groupId}`;
export const expensePageReadKey = (groupId: string) => `expensePage:${groupId}`;
export const settlementReadKey = (settlementId: string) => `settlement:${settlementId}`;
export const sharedSpendingReadKey = (userId: string) => `sharedSpending:${userId}`;
export const CHARGES_READ_KEY = "charges";
export const MY_EXPENSES_READ_KEY = "myExpenses";
export const HOSTED_ASSIGNMENT_ROOMS_READ_KEY = "hostedAssignmentRooms";
export const MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY = "myOpenAssignmentRooms";

/** Nothing has been attempted for this resource yet. */
export const IDLE_READ: ResourceReadState = { status: "idle" };

interface AppStateData {
  hydrated: boolean;
  me: Me | null;
  groups: Record<string, GroupSnapshot>;
  groupOrder: string[];
  expenseLists: Record<string, ExpenseListState>;
  /** Cross-group history for the bills screen, ordered by the server. */
  myExpenses: ExpenseListState;
  expenses: Record<string, ExpenseSummary>;
  expenseDetails: Record<string, ExpenseDetail>;
  assignmentRoomsByExpenseId: Record<string, AssignmentRoomExpenseMetadata>;
  openAssignmentRoomsByGroupId: Record<string, OpenAssignmentRoom[]>;
  /** Open and in-review rooms the signed-in account hosts, newest first. */
  hostedAssignmentRooms: HostedAssignmentRoom[];
  assignmentRoomSummaries: Record<string, AssignmentRoomSummary>;
  assignmentRoomAccess: Record<string, AssignmentRoomAccess>;
  activity: {
    items: GroupEvent[];
    oldestId: number | null;
    /** The server had no older rows on the last successful page. */
    complete: boolean;
    read: ResourceReadState;
    /** Local-only read receipts for notification rows, pruned to the cached window. */
    readIds: number[];
    /** Local-only dismissed notification rows, pruned to the cached window. */
    dismissedIds: number[];
  };
  /** Newest activity each account has actually seen, keyed by account id. */
  activityViewedAt: Record<string, string>;
  /**
   * Authoritative per-settlement reads, keyed by settlement id. Runtime only:
   * never persisted, cleared by reset(), and pruned with the owning group.
   */
  settlementDetails: Record<string, Settlement>;
  /**
   * Per-person shared-spending summaries, keyed by the other user's id.
   * Runtime only: never persisted, cleared by reset().
   */
  sharedSpending: Record<string, SharedSpending>;
  conversations: Record<string, ConversationState>;
  vendorCharges: VendorCharge[];
  /** Server-owned charge history metadata: cursor, totals and today's sum. */
  chargeSummary: {
    cursor: PageCursor | null;
    complete: boolean;
    total: number | null;
    receivedCount: number | null;
    receivedTodayCents: number | null;
  };
  /**
   * Read lifecycle per resource, keyed by the helpers below. Runtime only, and
   * cleared by reset(), so it is never inherited across accounts.
   */
  reads: Record<string, ResourceReadState>;
  lastBootstrapAt: string | null;
  /** Lifecycle of the bootstrap read for the currently authenticated account. */
  bootstrapStatus: "idle" | "loading" | "ready" | "error";
  bootstrapErrorCode: LedgerErrorCode | null;
  /**
   * Account whose bootstrap last committed. Persisted so a reload can tell
   * "known-good data for this account" from "some account's stale cache".
   */
  lastBootstrappedAccountId: string | null;
  blockedUsers: UserProfile[];
  /**
   * Encrypted ledger readiness per group id. Runtime only, cleared by reset():
   * a fold is rebuilt from the fact cache, never trusted from this store.
   */
  ledgerRead: Record<string, LedgerReadStatus>;
  /** Display health of projected expenses, keyed by expense id. Runtime only. */
  expenseHealth: Record<string, ExpenseReadHealth>;
  /** Own Pix key status as this device knows it. Runtime only, set by the sync layer. */
  ownPix: OwnPixStatus;
}

export interface AppState extends AppStateData {
  setHydrated(): void;
  applyBootstrap(b: Bootstrap, knownGroupIds?: readonly string[]): void;
  applyLedgerBootstrap(b: LedgerBootstrap, knownGroupIds?: readonly string[]): void;
  setBootstrapLoading(): void;
  setBootstrapError(code: LedgerErrorCode): void;
  applyGroup(s: GroupSnapshot): void;
  applyLedgerMetadata(meta: GroupLedgerMetadata[]): void;
  applyLedgerProjection(input: {
    snapshot: GroupSnapshot;
    status: LedgerReadStatus;
    health: Record<string, ExpenseReadHealth>;
  }): void;
  applyExpenseHealth(health: Record<string, ExpenseReadHealth>): void;
  applyOpenAssignmentRooms(groupId: string, rooms: OpenAssignmentRoom[]): void;
  applyAllOpenAssignmentRooms(
    rooms: OpenAssignmentRoom[],
    appliesToGroup?: (groupId: string) => boolean,
  ): void;
  applyHostedAssignmentRooms(rooms: HostedAssignmentRoom[]): void;
  applyAssignmentRoomSummaries(summaries: AssignmentRoomSummary[]): void;
  setAssignmentRoomAccess(entries: AssignmentRoomAccessEntry[]): void;
  markOpenAssignmentRoomJoined(groupId: string, roomId: string): void;
  setGroupArchivedAt(groupId: string, archivedAt: string | null): void;
  removeGroup(groupId: string): void;
  applyExpenseDetail(d: ExpenseDetail): void;
  applyExpenseContext(context: ExpenseContext): void;
  applySettlementDetail(s: Settlement): void;
  applySharedSpending(userId: string, spending: SharedSpending): void;
  applyExpensePage(groupId: string, page: ExpensePage): void;
  applyMyExpensePage(page: ExpensePage, reset: boolean): void;
  applyActivity(page: { items: GroupEvent[]; complete: boolean; oldestWireId: number | null }): void;
  setActivityRead(read: ResourceReadState): void;
  setResourceRead(key: string, read: ResourceReadState): void;
  markActivityViewed(accountId: string, newestAt: string): void;
  markEventRead(eventId: number): void;
  dismissEvent(eventId: number): void;
  applyConversation(groupId: string, merge: ConversationMerge): void;
  applyUserBlocks(users: UserProfile[]): void;
  setConversationReconcile(groupId: string, status: ConversationReconcileState["status"]): void;
  upsertExpense(summary: ExpenseSummary): void;
  replaceExpenseId(oldId: string, newId: string): void;
  patch(fn: (state: AppState) => Partial<AppState>): void;
  applyChargePage(page: ChargePage, reset: boolean): void;
  upsertVendorCharge(c: VendorCharge): void;
  setOwnPix(status: OwnPixStatus): void;
  reset(): void;
}

const initialData: AppStateData = {
  hydrated: false,
  me: null,
  ownPix: { kind: "loading" },
  groups: {},
  groupOrder: [],
  expenseLists: {},
  myExpenses: { ids: [], cursor: null, complete: false, total: null },
  expenses: {},
  expenseDetails: {},
  assignmentRoomsByExpenseId: {},
  openAssignmentRoomsByGroupId: {},
  hostedAssignmentRooms: [],
  assignmentRoomSummaries: {},
  assignmentRoomAccess: {},
  activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
  activityViewedAt: {},
  settlementDetails: {},
  sharedSpending: {},
  conversations: {},
  vendorCharges: [],
  chargeSummary: {
    cursor: null,
    complete: false,
    total: null,
    receivedCount: null,
    receivedTodayCents: null,
  },
  reads: {},
  lastBootstrapAt: null,
  bootstrapStatus: "idle",
  bootstrapErrorCode: null,
  lastBootstrappedAccountId: null,
  blockedUsers: [],
  ledgerRead: {},
  expenseHealth: {},
};

function isHostedStatus(status: AssignmentRoomSummary["status"]): boolean {
  return status === "open" || status === "closed";
}

function hostedFromSummary(
  summary: AssignmentRoomSummary,
  groupName: string | null,
): HostedAssignmentRoom {
  return {
    id: summary.id,
    groupId: summary.groupId,
    groupName,
    status: summary.status,
    revision: summary.revision,
    title: summary.title,
    occurredOn: summary.occurredOn,
    totalCents: summary.totalCents,
    host: summary.host,
    createdAt: summary.createdAt,
    itemCount: summary.itemCount,
    ownedItemCount: summary.ownedItemCount,
    claimers: summary.claimers,
    expenseId: summary.expenseId,
  };
}

function patchHostedRoom(
  rooms: HostedAssignmentRoom[],
  summary: AssignmentRoomSummary,
): HostedAssignmentRoom[] {
  const listed = rooms.find((room) => room.id === summary.id);
  if (listed === undefined || summary.revision <= listed.revision) return rooms;
  if (!isHostedStatus(summary.status)) return rooms.filter((room) => room.id !== summary.id);
  return rooms.map((room) =>
    room.id === summary.id ? hostedFromSummary(summary, room.groupName) : room,
  );
}

interface OpenRoomsWorking {
  hostedAssignmentRooms: HostedAssignmentRoom[];
  assignmentRoomSummaries: Record<string, AssignmentRoomSummary>;
  assignmentRoomAccess: Record<string, AssignmentRoomAccess>;
  openAssignmentRoomsByGroupId: Record<string, OpenAssignmentRoom[]>;
}

/**
 * The single merge rule for one group's open-rooms list: newer revisions win
 * the summary cache, a fresher summary patches the hosted card, a cached
 * higher revision keeps its body while adopting the response's `joined`,
 * only open rooms are listed, and `joined` feeds the access map. Mutates the
 * caller's working copies; an unchanged empty list keeps its reference.
 */
function mergeOpenRooms(
  working: OpenRoomsWorking,
  groupId: string,
  rooms: OpenAssignmentRoom[],
): void {
  for (const room of rooms) {
    const cached = working.assignmentRoomSummaries[room.id];
    if (cached === undefined || room.revision > cached.revision) {
      working.assignmentRoomSummaries[room.id] = room;
    }
  }
  for (const room of rooms) {
    working.hostedAssignmentRooms = patchHostedRoom(working.hostedAssignmentRooms, room);
  }
  const list = rooms
    .map((room) => {
      const cached = working.assignmentRoomSummaries[room.id];
      return cached !== undefined && cached.revision > room.revision
        ? { ...cached, joined: room.joined }
        : room;
    })
    .filter((room) => room.status === "open");
  const existing = working.openAssignmentRoomsByGroupId[groupId];
  if (list.length === 0 && existing !== undefined && existing.length === 0) return;
  for (const room of list) {
    if (room.joined) working.assignmentRoomAccess[room.id] = "joined";
  }
  working.openAssignmentRoomsByGroupId[groupId] = list;
}

function normalizeCursor(value: unknown): PageCursor | null {
  const record =
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  if (record === null || typeof record.createdAt !== "string" || typeof record.id !== "string") {
    return null;
  }
  return { createdAt: record.createdAt, id: record.id };
}

function normalizeExpenseList(value: unknown): ExpenseListState {
  const record =
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const ids = Array.isArray(record.ids)
    ? record.ids.filter((id): id is string => typeof id === "string")
    : [];
  const complete = typeof record.complete === "boolean" ? record.complete : false;
  const total =
    typeof record.total === "number" && Number.isInteger(record.total) && record.total >= 0
      ? record.total
      : null;
  return {
    ids,
    cursor: normalizeCursor(record.cursor ?? record.oldestCursor),
    complete,
    total,
  };
}


function normalizeConversationReconcile(value: unknown): ConversationReconcileState {
  const record =
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  return {
    status: "idle",
    readableThroughMessageId:
      record !== null && typeof record.readableThroughMessageId === "string"
        ? record.readableThroughMessageId
        : null,
  };
}

function withoutConversationEvents(conversation: ConversationState): ConversationState {
  return { ...conversation, events: [], eventCursor: null, eventsComplete: false };
}

export function migrateAppState(persisted: unknown, version: number): AppStateData {
  const root =
    persisted !== null && typeof persisted === "object" && !Array.isArray(persisted)
      ? (persisted as Record<string, unknown>)
      : {};
  const dropChatProjections = version < 9;
  const dropMoneyProjections = version < 10;
  const legacy = root as Partial<AppStateData>;
  const groups: Record<string, GroupSnapshot> = {};
  const persistedGroups =
    root.groups !== null && typeof root.groups === "object" && !Array.isArray(root.groups)
      ? (root.groups as Record<string, unknown>)
      : {};
  for (const [id, value] of Object.entries(persistedGroups)) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) continue;
    const snapshot = value as GroupSnapshot;
    const members = Array.isArray(snapshot.members)
      ? snapshot.members.map((member) => ({
          ...member,
          user: member?.user
            ? { ...member.user, isBot: member.user.isBot ?? false }
            : member?.user,
        }))
      : [];
    const normalized = {
      ...snapshot,
      members,
      expenseCount: snapshot.expenseCount ?? 0,
      pairwiseEdges: snapshot.pairwiseEdges ?? [],
      archivedAt: snapshot.archivedAt ?? null,
      financialHistorySharedAt: snapshot.financialHistorySharedAt ?? null,
      formerMembers: Array.isArray(snapshot.formerMembers) ? snapshot.formerMembers : [],
    };
    groups[id] = dropMoneyProjections ? moneylessSnapshot(normalized) : normalized;
  }

  const expenseLists: Record<string, ExpenseListState> = {};
  const persistedExpenseLists =
    !dropMoneyProjections &&
    root.expenseLists !== null &&
    typeof root.expenseLists === "object" &&
    !Array.isArray(root.expenseLists)
      ? (root.expenseLists as Record<string, unknown>)
      : {};
  for (const [groupId, value] of Object.entries(persistedExpenseLists)) {
    expenseLists[groupId] = normalizeExpenseList(value);
  }

  const persistedActivity =
    root.activity !== null && typeof root.activity === "object" && !Array.isArray(root.activity)
      ? (root.activity as Record<string, unknown>)
      : {};
  const activity: AppStateData["activity"] = {
    items: !dropMoneyProjections && Array.isArray(persistedActivity.items)
      ? (persistedActivity.items as GroupEvent[]).map((event) => ({
          ...event,
          actor: event?.actor
            ? { ...event.actor, isBot: event.actor.isBot ?? false }
            : event?.actor,
        }))
      : [],
    oldestId: !dropMoneyProjections && typeof persistedActivity.oldestId === "number"
      ? persistedActivity.oldestId
      : null,
    complete: !dropMoneyProjections && persistedActivity.complete === true,
    read: { status: "idle" },
    readIds: Array.isArray(persistedActivity.readIds)
      ? persistedActivity.readIds.filter((id): id is number => typeof id === "number")
      : [],
    dismissedIds: Array.isArray(persistedActivity.dismissedIds)
      ? persistedActivity.dismissedIds.filter((id): id is number => typeof id === "number")
      : [],
  };

  const conversations: Record<string, ConversationState> = {};
  const persistedConversations =
    root.conversations !== null &&
    typeof root.conversations === "object" &&
    !Array.isArray(root.conversations)
      ? (root.conversations as Record<string, unknown>)
      : {};
  for (const [groupId, value] of Object.entries(persistedConversations)) {
    const cached =
      value !== null && typeof value === "object" && !Array.isArray(value)
        ? (value as Partial<ConversationState>)
        : {};
    const rawMessages = Array.isArray(cached.messages) ? (cached.messages as ChatMessage[]) : [];
    const messages = rawMessages.map((msg) => ({
      ...msg,
      sender: msg?.sender
        ? { ...msg.sender, isBot: msg.sender.isBot ?? false }
        : msg?.sender,
    }));
    const events = !dropMoneyProjections && Array.isArray(cached.events)
      ? cached.events.map((event) => ({
          ...event,
          actor: event?.actor
            ? { ...event.actor, isBot: event.actor.isBot ?? false }
            : event?.actor,
        }))
      : [];
    const paired =
      cached.messagesComplete !== undefined && cached.eventsComplete !== undefined;
    conversations[groupId] = paired
      ? conversationState({
          ...cached,
          messages,
          events,
          messageCursor: normalizeCursor(cached.messageCursor),
          eventCursor: dropMoneyProjections ? null : normalizeCursor(cached.eventCursor),
          messagesComplete: cached.messagesComplete === true,
          eventsComplete: !dropMoneyProjections && cached.eventsComplete === true,
          reconcile: normalizeConversationReconcile(cached.reconcile),
        })
      : conversationState({
          messages,
          events,
          messageCursor: null,
          messagesComplete: false,
          eventCursor: null,
          eventsComplete: false,
          readWatermark: null,
          reconcile: { status: "idle", readableThroughMessageId: null },
        });
  }

  const persistedExpenses =
    !dropMoneyProjections &&
    root.expenses !== null && typeof root.expenses === "object" && !Array.isArray(root.expenses)
      ? (root.expenses as Record<string, ExpenseSummary>)
      : {};
  const persistedExpenseDetails =
    !dropMoneyProjections &&
    root.expenseDetails !== null &&
    typeof root.expenseDetails === "object" &&
    !Array.isArray(root.expenseDetails)
      ? (root.expenseDetails as Record<string, ExpenseDetail>)
      : {};
  const expenseDetails: Record<string, ExpenseDetail> = {};
  for (const [id, value] of Object.entries(persistedExpenseDetails)) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) continue;
    const detail = value as ExpenseDetail;
    const participants = Array.isArray(detail.participants)
      ? detail.participants.map((p) => ({
          ...p,
          user: p?.user ? { ...p.user, isBot: p.user.isBot ?? false } : p?.user,
        }))
      : [];
    expenseDetails[id] = {
      ...detail,
      participants,
    };
  }
  const persistedAssignmentRooms =
    root.assignmentRoomsByExpenseId !== null &&
    typeof root.assignmentRoomsByExpenseId === "object" &&
    !Array.isArray(root.assignmentRoomsByExpenseId)
      ? (root.assignmentRoomsByExpenseId as Record<string, unknown>)
      : {};
  const assignmentRoomsByExpenseId: Record<
    string,
    AssignmentRoomExpenseMetadata
  > = {};
  for (const [expenseId, value] of Object.entries(persistedAssignmentRooms)) {
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof (value as Record<string, unknown>).id === "string" &&
      typeof (value as Record<string, unknown>).hostUserId === "string"
    ) {
      assignmentRoomsByExpenseId[expenseId] =
        value as AssignmentRoomExpenseMetadata;
    }
  }
  const openAssignmentRoomsByGroupId: Record<string, OpenAssignmentRoom[]> = {};
  const persistedOpenRooms =
    root.openAssignmentRoomsByGroupId !== null &&
    typeof root.openAssignmentRoomsByGroupId === "object" &&
    !Array.isArray(root.openAssignmentRoomsByGroupId)
      ? (root.openAssignmentRoomsByGroupId as Record<string, unknown>)
      : {};
  for (const [groupId, value] of Object.entries(persistedOpenRooms)) {
    if (!Array.isArray(value)) continue;
    openAssignmentRoomsByGroupId[groupId] = value.filter(
      (room): room is OpenAssignmentRoom =>
        typeof room === "object" &&
        room !== null &&
        !Array.isArray(room) &&
        typeof (room as Record<string, unknown>).id === "string",
    );
  }
  const hostedAssignmentRooms = Array.isArray(root.hostedAssignmentRooms)
    ? root.hostedAssignmentRooms.filter(
        (room): room is HostedAssignmentRoom =>
          typeof room === "object" &&
          room !== null &&
          !Array.isArray(room) &&
          typeof (room as Record<string, unknown>).id === "string",
      )
    : [];
  const groupOrder = Array.isArray(root.groupOrder)
    ? root.groupOrder.filter((id): id is string => typeof id === "string")
    : [];
  const activityViewedAt =
    root.activityViewedAt !== null &&
    typeof root.activityViewedAt === "object" &&
    !Array.isArray(root.activityViewedAt)
      ? Object.fromEntries(
          Object.entries(root.activityViewedAt).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )
      : {};
  const chargeSummary =
    root.chargeSummary !== null &&
    typeof root.chargeSummary === "object" &&
    !Array.isArray(root.chargeSummary)
      ? {
          ...initialData.chargeSummary,
          ...(root.chargeSummary as Partial<AppStateData["chargeSummary"]>),
        }
      : initialData.chargeSummary;

  return {
    ...initialData,
    me: legacy.me ? { ...legacy.me, isBot: legacy.me.isBot ?? false } : null,
    groups: dropChatProjections ? {} : groups,
    groupOrder: dropChatProjections ? [] : groupOrder,
    expenseLists,
    myExpenses: dropMoneyProjections ? initialData.myExpenses : normalizeExpenseList(root.myExpenses),
    expenses: persistedExpenses,
    expenseDetails,
    assignmentRoomsByExpenseId,
    openAssignmentRoomsByGroupId,
    hostedAssignmentRooms,
    activity,
    activityViewedAt,
    conversations: dropChatProjections ? {} : conversations,
    vendorCharges: Array.isArray(root.vendorCharges)
      ? (root.vendorCharges as VendorCharge[])
      : [],
    chargeSummary,
    lastBootstrapAt:
      dropChatProjections || typeof legacy.lastBootstrapAt !== "string"
        ? null
        : legacy.lastBootstrapAt,
    lastBootstrappedAccountId:
      !dropChatProjections && typeof legacy.lastBootstrappedAccountId === "string"
        ? legacy.lastBootstrappedAccountId
        : null,
    blockedUsers: !dropChatProjections && Array.isArray(legacy.blockedUsers) ? legacy.blockedUsers : [],
  };
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      ...initialData,
      setHydrated: () => set({ hydrated: true }),

      applyBootstrap: (b, knownGroupIds) =>
        set((state) => {
          const groups: Record<string, GroupSnapshot> = {};
          const expenseLists: Record<string, ExpenseListState> = {};
          const conversations: Record<string, ConversationState> = {};
          // Only groups the response actually won are allowed to contribute
          // expense summaries, so a stale snapshot cannot seed the map with
          // rows this store already superseded.
          let expenses = state.expenses;
          const ledgerRead = { ...state.ledgerRead };

          // Groups the caller had before the request started. Anything created
          // locally afterwards is newer than the response and is preserved;
          // anything removed afterwards must not be resurrected.
          const atRequestStart = knownGroupIds === undefined ? null : new Set(knownGroupIds);

          for (const snapshot of b.groups) {
            const id = snapshot.group.id;
            const current = state.groups[id];

            if (atRequestStart !== null && atRequestStart.has(id) && current === undefined) {
              // It existed when the request left and is gone now, so it was
              // removed locally afterwards: this response predates that.
              continue;
            }

            if (current !== undefined && snapshot.group.ledgerVersion < current.group.ledgerVersion) {
              // The response is older than what this store already holds, so
              // every slice derived from it stays as-is.
              groups[id] = current;
              const currentList = state.expenseLists[id];
              if (currentList !== undefined) expenseLists[id] = currentList;
              const currentConversation = state.conversations[id];
              if (currentConversation !== undefined) conversations[id] = currentConversation;
              continue;
            }

            expenses = upsertSummaries(expenses, snapshot.recentExpenses);
            groups[id] = snapshot;
            expenseLists[id] = listFromSeed(state.expenseLists[id], snapshot.recentExpenses);
            conversations[id] = state.conversations[id] ?? conversationState();
            ledgerRead[id] ??= PARENT_READY;
          }

          // Groups created locally after the request started are not in the
          // response yet, but they are newer than it.
          if (atRequestStart !== null) {
            for (const [id, snapshot] of Object.entries(state.groups)) {
              if (groups[id] !== undefined || atRequestStart.has(id)) continue;
              groups[id] = snapshot;
              const currentList = state.expenseLists[id];
              if (currentList !== undefined) expenseLists[id] = currentList;
              const currentConversation = state.conversations[id];
              if (currentConversation !== undefined) conversations[id] = currentConversation;
            }
          }

          const openAssignmentRoomsByGroupId: Record<string, OpenAssignmentRoom[]> =
            {};
          for (const [id, rooms] of Object.entries(state.openAssignmentRoomsByGroupId)) {
            if (groups[id] === undefined) continue;
            openAssignmentRoomsByGroupId[id] = rooms;
          }

          return {
            me: b.me,
            groups,
            groupOrder: computeGroupOrder(groups),
            expenseLists,
            conversations,
            expenses,
            openAssignmentRoomsByGroupId,
            ledgerRead,
            lastBootstrapAt: new Date().toISOString(),
            bootstrapStatus: "ready" as const,
            bootstrapErrorCode: null,
            lastBootstrappedAccountId: b.me.id,
          };
        }),

      // Groups the caller knew when the request left decide what absence
      // means: one created since is newer than the response and stays, one
      // removed since is not resurrected, and any other is dropped.
      applyLedgerBootstrap: (b, knownGroupIds) =>
        set((state) => {
          const atRequestStart = knownGroupIds === undefined ? null : new Set(knownGroupIds);
          const groups: Record<string, GroupSnapshot> = {};
          const conversations: Record<string, ConversationState> = {};
          for (const meta of b.groups) {
            const id = meta.group.id;
            const current = state.groups[id];
            if (atRequestStart !== null && atRequestStart.has(id) && current === undefined) continue;
            if (current !== undefined && meta.group.ledgerVersion < current.group.ledgerVersion) {
              groups[id] = current;
              continue;
            }
            const money = current === undefined
              ? EMPTY_GROUP_MONEY
              : { ...current, spending: current.overview?.spending ?? null };
            groups[id] = groupSnapshotOf({ meta, money, viewerId: b.me.id });
            conversations[id] = state.conversations[id] ?? conversationState();
          }
          for (const [id, snapshot] of Object.entries(state.groups)) {
            if (atRequestStart !== null && !atRequestStart.has(id)) groups[id] ??= snapshot;
          }
          const kept = <T>(slice: Record<string, T>): Record<string, T> =>
            Object.fromEntries(Object.entries(slice).filter(([id]) => groups[id] !== undefined));
          const dropped = (groupId: string): boolean => state.groups[groupId] !== undefined && groups[groupId] === undefined;
          const expenseDetails = Object.fromEntries(
            Object.entries(state.expenseDetails).filter(([, detail]) => !dropped(detail.expense.groupId)),
          );
          return {
            me: b.me,
            groups,
            groupOrder: computeGroupOrder(groups),
            expenseLists: kept(state.expenseLists),
            conversations: { ...kept(state.conversations), ...conversations },
            openAssignmentRoomsByGroupId: kept(state.openAssignmentRoomsByGroupId),
            ledgerRead: kept(state.ledgerRead),
            expenseDetails,
            assignmentRoomsByExpenseId: Object.fromEntries(Object.entries(state.assignmentRoomsByExpenseId)
              .filter(([id]) => !(id in state.expenseDetails) || id in expenseDetails)),
            settlementDetails: Object.fromEntries(
              Object.entries(state.settlementDetails).filter(([, settlement]) => !dropped(settlement.groupId)),
            ),
            lastBootstrapAt: new Date().toISOString(),
            bootstrapStatus: "ready" as const,
            bootstrapErrorCode: null,
            lastBootstrappedAccountId: b.me.id,
          };
        }),

      setBootstrapLoading: () =>
        set((state) => ({
          bootstrapStatus: "loading" as const,
          bootstrapErrorCode: state.bootstrapStatus === "error" ? null : state.bootstrapErrorCode,
        })),

      // Failure records why without clearing projections: known-good data
      // stays on screen behind a retryable warning.
      setBootstrapError: (code) =>
        set({ bootstrapStatus: "error" as const, bootstrapErrorCode: code }),

      applyGroup: (s) =>
        set((state) => {
          const id = s.group.id;
          const current = state.groups[id];
          if (current && s.group.ledgerVersion < current.group.ledgerVersion) return {};
          const groups = { ...state.groups, [id]: s };
          const expenses = upsertSummaries(state.expenses, s.recentExpenses);
          return {
            groups,
            groupOrder: computeGroupOrder(groups),
            expenses,
            expenseLists: {
              ...state.expenseLists,
              [id]: listFromSeed(state.expenseLists[id], s.recentExpenses),
            },
            ledgerRead: state.ledgerRead[id] === undefined
              ? { ...state.ledgerRead, [id]: PARENT_READY }
              : state.ledgerRead,
          };
        }),

      // Metadata never carries money: a group the store already projected
      // keeps its balances and lists, and a new one starts without any.
      applyLedgerMetadata: (metas) =>
        set((state) => {
          const viewerId = state.me?.id ?? null;
          const groups = { ...state.groups };
          for (const meta of metas) {
            const current = groups[meta.group.id];
            if (current !== undefined && meta.group.ledgerVersion < current.group.ledgerVersion) continue;
            const money = current === undefined
              ? EMPTY_GROUP_MONEY
              : { ...current, spending: current.overview?.spending ?? null };
            groups[meta.group.id] = groupSnapshotOf({ meta, money, viewerId });
          }
          return { groups, groupOrder: computeGroupOrder(groups) };
        }),

      // Only a ready read publishes money, and never behind what this store
      // already shows; a locked or failed read keeps the last ready money.
      applyLedgerProjection: ({ snapshot, status, health }) =>
        set((state) => {
          const id = snapshot.group.id;
          if (status.kind !== "ready") return { ledgerRead: { ...state.ledgerRead, [id]: status } };
          const current = state.groups[id];
          const previous = state.ledgerRead[id];
          if (current !== undefined && snapshot.group.ledgerVersion < current.group.ledgerVersion) return {};
          if (previous?.kind === "ready" && previous.lastSeq > status.lastSeq) return {};
          const groups = { ...state.groups, [id]: snapshot };
          return {
            groups,
            groupOrder: computeGroupOrder(groups),
            expenses: upsertSummaries(state.expenses, snapshot.recentExpenses),
            expenseLists: {
              ...state.expenseLists,
              [id]: listFromSeed(state.expenseLists[id], snapshot.recentExpenses),
            },
            ledgerRead: { ...state.ledgerRead, [id]: status },
            expenseHealth: mergeExpenseHealth(state.expenseHealth, health),
          };
        }),

      applyExpenseHealth: (health) =>
        set((state) => ({ expenseHealth: mergeExpenseHealth(state.expenseHealth, health) })),

      setGroupArchivedAt: (groupId, archivedAt) =>
        set((state) => {
          const current = state.groups[groupId];
          if (current === undefined || current.archivedAt === archivedAt) return {};
          return {
            groups: { ...state.groups, [groupId]: { ...current, archivedAt } },
          };
        }),

      removeGroup: (groupId) =>
        set((state) => {
          if (!(groupId in state.groups)) return {};
          const groups = { ...state.groups };
          delete groups[groupId];
          const expenseLists = { ...state.expenseLists };
          delete expenseLists[groupId];
          const conversations = { ...state.conversations };
          delete conversations[groupId];
          const expenses: Record<string, ExpenseSummary> = {};
          for (const [id, summary] of Object.entries(state.expenses)) {
            if (summary.groupId !== groupId) expenses[id] = summary;
          }
          const expenseDetails: Record<string, ExpenseDetail> = {};
          for (const [id, detail] of Object.entries(state.expenseDetails)) {
            if (detail.expense.groupId !== groupId) expenseDetails[id] = detail;
          }
          const assignmentRoomsByExpenseId = Object.fromEntries(
            Object.entries(state.assignmentRoomsByExpenseId).filter(
              ([expenseId]) => expenseDetails[expenseId] !== undefined,
            ),
          );
          const openAssignmentRoomsByGroupId = {
            ...state.openAssignmentRoomsByGroupId,
          };
          delete openAssignmentRoomsByGroupId[groupId];
          const assignmentRoomSummaries: Record<string, AssignmentRoomSummary> = {};
          const assignmentRoomAccess: Record<string, AssignmentRoomAccess> = {};
          for (const [id, summary] of Object.entries(state.assignmentRoomSummaries)) {
            if (summary.groupId === groupId) continue;
            assignmentRoomSummaries[id] = summary;
            const access = state.assignmentRoomAccess[id];
            if (access !== undefined) assignmentRoomAccess[id] = access;
          }
          const settlementDetails: Record<string, Settlement> = {};
          for (const [id, settlement] of Object.entries(state.settlementDetails)) {
            if (settlement.groupId !== groupId) settlementDetails[id] = settlement;
          }
          const ledgerRead = { ...state.ledgerRead };
          delete ledgerRead[groupId];
          const expenseHealth = Object.fromEntries(
            Object.entries(state.expenseHealth).filter(([expenseId]) => expenses[expenseId] !== undefined),
          );
          return {
            groups,
            groupOrder: computeGroupOrder(groups),
            expenseLists,
            conversations,
            expenses,
            expenseDetails,
            assignmentRoomsByExpenseId,
            openAssignmentRoomsByGroupId,
            assignmentRoomSummaries,
            assignmentRoomAccess,
            settlementDetails,
            ledgerRead,
            expenseHealth,
          };
        }),

      applyOpenAssignmentRooms: (groupId, rooms) =>
        set((state) => {
          if (state.groups[groupId] === undefined) return {};
          const working: OpenRoomsWorking = {
            hostedAssignmentRooms: state.hostedAssignmentRooms,
            assignmentRoomSummaries: { ...state.assignmentRoomSummaries },
            assignmentRoomAccess: { ...state.assignmentRoomAccess },
            openAssignmentRoomsByGroupId: { ...state.openAssignmentRoomsByGroupId },
          };
          mergeOpenRooms(working, groupId, rooms);
          return working;
        }),

      applyAllOpenAssignmentRooms: (rooms, appliesToGroup) =>
        set((state) => {
          const canApply = (groupId: string): boolean =>
            appliesToGroup === undefined || appliesToGroup(groupId);
          const roomsByGroupId: Record<string, OpenAssignmentRoom[]> = {};
          for (const room of rooms) {
            const known = roomsByGroupId[room.groupId];
            if (known === undefined) roomsByGroupId[room.groupId] = [room];
            else known.push(room);
          }

          const viewerId = state.me?.id ?? null;
          const working: OpenRoomsWorking = {
            hostedAssignmentRooms: state.hostedAssignmentRooms,
            assignmentRoomSummaries: { ...state.assignmentRoomSummaries },
            assignmentRoomAccess: { ...state.assignmentRoomAccess },
            openAssignmentRoomsByGroupId: { ...state.openAssignmentRoomsByGroupId },
          };
          let applied = false;

          // The server already filtered membership, so a group the store has
          // not published yet (bootstrap still in flight) keeps its list.
          for (const [groupId, groupRooms] of Object.entries(roomsByGroupId)) {
            if (!canApply(groupId)) continue;
            mergeOpenRooms(working, groupId, groupRooms);
            applied = true;
          }
          // A group the response omits has no open rooms, but only accepted
          // members' cached lists may be cleared.
          for (const [groupId, groupSnapshot] of Object.entries(state.groups)) {
            if (roomsByGroupId[groupId] !== undefined) continue;
            const accepted = groupSnapshot.members.some(
              (member) => member.userId === viewerId && member.status === "accepted",
            );
            if (!accepted || !canApply(groupId)) continue;
            mergeOpenRooms(working, groupId, []);
            applied = true;
          }
          return applied ? working : {};
        }),

      applyHostedAssignmentRooms: (rooms) =>
        set((state) => ({
          hostedAssignmentRooms: rooms
            .map((room) => {
              const cached =
                room.groupId === null ? undefined : state.assignmentRoomSummaries[room.id];
              return cached !== undefined && cached.revision > room.revision
                ? hostedFromSummary(cached, room.groupName)
                : room;
            })
            .filter((room) => isHostedStatus(room.status)),
        })),

      applyAssignmentRoomSummaries: (summaries) =>
        set((state) => {
          const assignmentRoomSummaries = { ...state.assignmentRoomSummaries };
          let openAssignmentRoomsByGroupId = state.openAssignmentRoomsByGroupId;
          let hostedAssignmentRooms = state.hostedAssignmentRooms;
          const meId = state.me?.id ?? null;
          for (const summary of summaries) {
            hostedAssignmentRooms = patchHostedRoom(hostedAssignmentRooms, summary);
            const cached = assignmentRoomSummaries[summary.id];
            if (cached !== undefined && summary.revision <= cached.revision) continue;
            assignmentRoomSummaries[summary.id] = summary;
            const rooms = openAssignmentRoomsByGroupId[summary.groupId];
            if (rooms === undefined) continue;
            const listed = rooms.find((room) => room.id === summary.id);
            if (listed === undefined) continue;
            if (summary.status !== "open") {
              openAssignmentRoomsByGroupId = {
                ...openAssignmentRoomsByGroupId,
                [summary.groupId]: rooms.filter((room) => room.id !== summary.id),
              };
              continue;
            }
            const selfClaimed =
              meId !== null &&
              summary.claimers.some((claimer) => claimer.userId === meId);
            openAssignmentRoomsByGroupId = {
              ...openAssignmentRoomsByGroupId,
              [summary.groupId]: rooms.map((room) =>
                room.id === summary.id ? { ...summary, joined: room.joined || selfClaimed } : room,
              ),
            };
          }
          return { assignmentRoomSummaries, openAssignmentRoomsByGroupId, hostedAssignmentRooms };
        }),

      setAssignmentRoomAccess: (entries) =>
        set((state) => {
          const assignmentRoomAccess = { ...state.assignmentRoomAccess };
          for (const { roomId, access } of entries) {
            if (access === "none") {
              delete assignmentRoomAccess[roomId];
            } else {
              assignmentRoomAccess[roomId] = access;
            }
          }
          return { assignmentRoomAccess };
        }),

      markOpenAssignmentRoomJoined: (groupId, roomId) =>
        set((state) => {
          const assignmentRoomAccess: Record<string, AssignmentRoomAccess> = {
            ...state.assignmentRoomAccess,
            [roomId]: "joined",
          };
          const rooms = state.openAssignmentRoomsByGroupId[groupId];
          if (rooms === undefined) return { assignmentRoomAccess };
          return {
            assignmentRoomAccess,
            openAssignmentRoomsByGroupId: {
              ...state.openAssignmentRoomsByGroupId,
              [groupId]: rooms.map((room) =>
                room.id === roomId ? { ...room, joined: true } : room,
              ),
            },
          };
        }),

      applyExpenseDetail: (d) =>
        set((state) => ({
          expenseDetails: { ...state.expenseDetails, [d.expense.id]: d },
          expenses: upsertSummaries(state.expenses, [summaryFromDetail(d, state.me?.id ?? null)]),
        })),

      applyExpenseContext: ({ detail, assignmentRoom }) =>
        set((state) => {
          const assignmentRoomsByExpenseId = {
            ...state.assignmentRoomsByExpenseId,
          };
          if (assignmentRoom === null) {
            delete assignmentRoomsByExpenseId[detail.expense.id];
          } else {
            assignmentRoomsByExpenseId[detail.expense.id] = assignmentRoom;
          }
          const summary = summaryFromDetail(detail, state.me?.id ?? null);
          const listed = state.expenses[summary.id];
          return {
            expenseDetails: {
              ...state.expenseDetails,
              [detail.expense.id]: detail,
            },
            // A detail read folded before a version the list already shows never moves the row back.
            expenses: listed !== undefined && listed.versionNo > summary.versionNo
              ? state.expenses
              : upsertSummaries(state.expenses, [summary]),
            assignmentRoomsByExpenseId,
          };
        }),

      // Void is terminal: a later confirmed read must not resurrect a
      // payment the store already holds as Desfeito.
      applySettlementDetail: (s) =>
        set((state) => {
          const cached = state.settlementDetails[s.id];
          if (cached !== undefined && cached.status === "voided" && s.status !== "voided") {
            return {};
          }
          return { settlementDetails: { ...state.settlementDetails, [s.id]: s } };
        }),

      applySharedSpending: (userId, spending) =>
        set((state) => ({
          sharedSpending: { ...state.sharedSpending, [userId]: spending },
        })),

      applyExpensePage: (groupId, page) =>
        set((state) => ({
          expenses: upsertSummaries(state.expenses, page.expenses),
          expenseLists: {
            ...state.expenseLists,
            [groupId]: appendPage(state.expenseLists[groupId], page),
          },
        })),

      applyMyExpensePage: (page, reset) =>
        set((state) => ({
          expenses: upsertSummaries(state.expenses, page.expenses),
          // A head load reseeds the list; an older page extends it.
          myExpenses: appendPage(reset ? undefined : state.myExpenses, page),
        })),

      // Rows are published only from a successful read, so a failure can never
      // shrink the list or mark it complete. The cursor follows the wire page,
      // so rows a reader leaves out can never stall paging.
      applyActivity: ({ items, complete, oldestWireId }) =>
        set((state) => {
          const merged = mergeActivity(state.activity.items, items);
          const cached = new Set(merged.items.map((event) => event.id));
          const cursors = [state.activity.oldestId, merged.oldestId, oldestWireId]
            .filter((id): id is number => id !== null);
          return {
            activity: {
              items: merged.items,
              oldestId: cursors.length === 0 ? null : Math.min(...cursors),
              complete,
              read: { status: "ready" as const },
              // Local read/dismiss state only outlives rows still cached.
              readIds: state.activity.readIds.filter((id) => cached.has(id)),
              dismissedIds: state.activity.dismissedIds.filter((id) => cached.has(id)),
            },
          };
        }),

      setActivityRead: (read) =>
        set((state) => ({ activity: { ...state.activity, read } })),

      setOwnPix: (ownPix) => set({ ownPix }),

      setResourceRead: (key, read) =>
        set((state) => ({ reads: { ...state.reads, [key]: read } })),

      markActivityViewed: (accountId, newestAt) =>
        set((state) => ({
          activityViewedAt: { ...state.activityViewedAt, [accountId]: newestAt },
        })),

      markEventRead: (eventId) =>
        set((state) =>
          state.activity.readIds.includes(eventId)
            ? {}
            : { activity: { ...state.activity, readIds: [...state.activity.readIds, eventId] } },
        ),

      dismissEvent: (eventId) =>
        set((state) =>
          state.activity.dismissedIds.includes(eventId)
            ? {}
            : {
                activity: {
                  ...state.activity,
                  dismissedIds: [...state.activity.dismissedIds, eventId],
                },
              },
        ),

      applyConversation: (groupId, merge) =>
        set((state) => {
          const merged = mergeConversation(
            state.conversations[groupId],
            merge,
            state.me?.id ?? null,
          );
          const blockedIds = new Set(state.blockedUsers.map((user) => user.id));
          return {
            conversations: {
              ...state.conversations,
              [groupId]: {
                ...merged,
                messages: merged.messages.filter((message) => !blockedIds.has(message.senderId)),
              },
            },
          };
        }),

      applyUserBlocks: (users) =>
        set((state) => {
          const blockedIds = new Set(users.map((user) => user.id));
          const unblocked = state.blockedUsers.some((user) => !blockedIds.has(user.id));
          const conversations: Record<string, ConversationState> = {};
          for (const [id, conversation] of Object.entries(state.conversations)) {
            conversations[id] = unblocked
              ? { ...conversation, messages: [], messageCursor: null, messagesComplete: false }
              : {
                  ...conversation,
                  messages: conversation.messages.filter((message) => !blockedIds.has(message.senderId)),
                };
          }
          return { blockedUsers: users, conversations };
        }),

      setConversationReconcile: (groupId, status) =>
        set((state) => {
          const conversation = state.conversations[groupId];
          if (conversation === undefined) return {};
          return {
            conversations: {
              ...state.conversations,
              [groupId]: { ...conversation, reconcile: { ...conversation.reconcile, status } },
            },
          };
        }),

      upsertExpense: (summary) =>
        set((state) => {
          const list = state.expenseLists[summary.groupId] ?? {
            ids: [],
            cursor: null,
            complete: false,
            total: null,
          };
          return {
            expenses: upsertSummaries(state.expenses, [summary]),
            expenseLists: {
              ...state.expenseLists,
              [summary.groupId]: {
                ...list,
                ids: [summary.id, ...list.ids.filter((id) => id !== summary.id)],
              },
            },
          };
        }),

      replaceExpenseId: (oldId, newId) =>
        set((state) => {
          const summary = state.expenses[oldId];
          if (!summary) return {};
          const expenses = { ...state.expenses };
          delete expenses[oldId];
          expenses[newId] = { ...summary, id: newId };
          const detail = state.expenseDetails[oldId];
          if (!detail) return { expenses, expenseLists: renameInLists(state.expenseLists, oldId, newId) };
          const expenseDetails = { ...state.expenseDetails };
          delete expenseDetails[oldId];
          expenseDetails[newId] = renameDetail(detail, newId);
          const assignmentRoomsByExpenseId = {
            ...state.assignmentRoomsByExpenseId,
          };
          const assignmentRoom = assignmentRoomsByExpenseId[oldId];
          delete assignmentRoomsByExpenseId[oldId];
          if (assignmentRoom) {
            assignmentRoomsByExpenseId[newId] = assignmentRoom;
          }
          return {
            expenses,
            expenseLists: renameInLists(state.expenseLists, oldId, newId),
            expenseDetails,
            assignmentRoomsByExpenseId,
          };
        }),
      applyChargePage: (page, reset) =>
        set((state) => {
          const known = new Set(reset ? [] : state.vendorCharges.map((c) => c.id));
          const rows = reset ? [] : state.vendorCharges;
          return {
            vendorCharges: [...rows, ...page.charges.filter((c) => !known.has(c.id))],
            chargeSummary: {
              cursor: page.nextCursor,
              complete: page.complete,
              total: page.total,
              receivedCount: page.receivedCount,
              receivedTodayCents: page.receivedTodayCents,
            },
          };
        }),

      upsertVendorCharge: (c) =>
        set((state) => {
          const idx = state.vendorCharges.findIndex((x) => x.id === c.id);
          if (idx === -1) {
            return { vendorCharges: [c, ...state.vendorCharges] };
          }
          const next = [...state.vendorCharges];
          next[idx] = c;
          return { vendorCharges: next };
        }),


      patch: (fn) => set((state) => fn(state)),

      reset: () => {
        set({ ...initialData, hydrated: true });
        useAppStore.persist.clearStorage();
      },
    }),
    {
      name: `dividimos-app:${STORAGE_NAMESPACE}`,
      storage: createJSONStorage(() => createIdbStorage(`dividimos:${STORAGE_NAMESPACE}`, "app")),
      partialize: (state) => ({
        me: state.me,
        groups: Object.fromEntries(Object.entries(state.groups).map(([id, group]) => [id, moneylessSnapshot(group)])),
        groupOrder: state.groupOrder,
        assignmentRoomsByExpenseId: state.assignmentRoomsByExpenseId,
        openAssignmentRoomsByGroupId: state.openAssignmentRoomsByGroupId,
        hostedAssignmentRooms: state.hostedAssignmentRooms,
        activity: { readIds: state.activity.readIds, dismissedIds: state.activity.dismissedIds },
        activityViewedAt: state.activityViewedAt,
        conversations: Object.fromEntries(
          Object.entries(state.conversations).map(([id, conversation]) => [id, withoutConversationEvents(conversation)]),
        ),
        vendorCharges: state.vendorCharges,
        chargeSummary: state.chargeSummary,
        lastBootstrapAt: state.lastBootstrapAt,
        lastBootstrappedAccountId: state.lastBootstrappedAccountId,
        blockedUsers: state.blockedUsers,
      }),
      merge: (persisted, current) => {
        const cached = persisted as Partial<AppStateData> | undefined;
        return {
          ...current,
          ...cached,
          activity: cached?.activity === undefined ? current.activity : { ...current.activity, ...cached.activity },
        };
      },
      onRehydrateStorage: () => () => {
        useAppStore.setState({ hydrated: true });
      },
      skipHydration: true,
      migrate: migrateAppState,
      version: 10,
    },
  ),
);

