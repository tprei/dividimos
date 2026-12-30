"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  type ConversationsState,
  conversationsAfterBlocks,
  initialConversations,
  withConversation,
  withReconcileStatus,
} from "@/conversations/application/conversations-slice";
import type { ConversationMerge, ConversationReconcileState } from "@/conversations/domain/conversation-state";
import {
  type ExpensesState,
  initialExpenses,
  withExpenseDetail,
  withExpenseHealth,
  withExpensePage,
  withMyExpensePage,
} from "@/expenses/application/expenses-slice";
import { upsertSummaries } from "@/expenses/domain/expense-list";
import { type GroupsState, initialGroups, withArchivedAt, withLedgerMetadata } from "@/groups/application/groups-slice";
import type { GroupSnapshot } from "@/groups/domain/group";
import {
  moneylessSnapshot,
  type OpenedGroupMetadata,
  type OpenedLedgerBootstrap,
  withoutOpenedIdentity,
} from "@/groups/domain/group-snapshot";
import { isAcceptedMember } from "@/groups/domain/membership";
import type { ExpensePage, ExpenseReadHealth, ExpenseSummary, ExpenseContext } from "@/ledger/domain/expense-record";
import type { Settlement } from "@/ledger/domain/settlement-record";
import type { SharedSpending } from "@/ledger/domain/spending";
import { createIdbStorage } from "@/shared/device/idb-storage";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import type { RequestErrorCode } from "@/shared/kernel/request-error";
import { initialPeople, type PeopleState } from "@/people/application/people-slice";
import type { Person } from "@/people/domain/person";
import {
  initialRooms,
  type RoomsState,
  withAllOpenRooms,
  withExpenseRoom,
  withHostedRooms,
  withOpenRooms,
  withRoomAccess,
  withRoomJoined,
  withRoomSummaries,
} from "@/rooms/application/rooms-slice";
import {
  initialSettlements,
  type SettlementsState,
  withCharge,
  withChargePage,
  withSettlementDetail,
} from "@/settlements/application/settlements-slice";
import type { ChargePage, Charge } from "@/settlements/domain/charge";
import {
  type CopiedPix,
  stillWorthAsking,
  withCopy,
  withoutCopy,
  withoutShownCopy,
} from "@/settlements/domain/copied-pix";
import type { OwnPixStatus } from "@/settlements/domain/pix-key";
import {
  type ActivityPage,
  type ActivityState,
  initialActivity,
  withActivityPage,
  withEventMarked,
} from "@/shell/application/activity-slice";
import { applyStartUp } from "@/store/apply-start-up";
import { type LedgerProjection, publishGroup } from "@/store/publish-group";
import type { ResourceReadState } from "@/shared/kernel/read-state";
import { withoutGroup } from "@/store/remove-group";
import type { RoomAccessEntry, RoomSummary, OpenRoom } from "@/rooms/domain/room";

const STORAGE_NAMESPACE = getSupabaseStorageNamespace();

interface StartUpState {
  hydrated: boolean;
  /**
   * Read lifecycle per resource, keyed by the helpers in read-keys. Runtime
   * only, and cleared by reset(), so it is never inherited across accounts.
   */
  reads: Record<string, ResourceReadState>;
  lastBootstrapAt: string | null;
  /** Lifecycle of the bootstrap read for the currently authenticated account. */
  bootstrapStatus: "idle" | "loading" | "ready" | "error";
  bootstrapErrorCode: RequestErrorCode | null;
  /**
   * Account whose bootstrap last committed. Persisted so a reload can tell
   * "known-good data for this account" from "some account's stale cache".
   */
  lastBootstrappedAccountId: string | null;
}

type AppStateData = StartUpState &
  PeopleState &
  GroupsState &
  ExpensesState &
  SettlementsState &
  RoomsState &
  ConversationsState &
  ActivityState;

export type AppState = AppStateData & {
  applyLedgerBootstrap(b: OpenedLedgerBootstrap, knownGroupIds?: readonly string[]): void;
  setBootstrapLoading(): void;
  setBootstrapError(code: RequestErrorCode): void;
  applyLedgerMetadata(meta: OpenedGroupMetadata[]): void;
  applyLedgerProjection(input: LedgerProjection): GroupSnapshot | undefined;
  applyExpenseHealth(health: Record<string, ExpenseReadHealth>): void;
  applyOpenAssignmentRooms(groupId: string, rooms: OpenRoom[]): void;
  applyAllOpenAssignmentRooms(rooms: OpenRoom[], appliesToGroup?: (groupId: string) => boolean): void;
  applyHostedAssignmentRooms(rooms: RoomSummary[]): void;
  applyAssignmentRoomSummaries(summaries: RoomSummary[]): void;
  setAssignmentRoomAccess(entries: RoomAccessEntry[]): void;
  markOpenAssignmentRoomJoined(groupId: string, roomId: string): void;
  setGroupArchivedAt(groupId: string, archivedAt: string | null): void;
  removeGroup(groupId: string): void;
  applyExpenseContext(context: ExpenseContext): void;
  applySettlementDetail(s: Settlement): void;
  applySharedSpending(userId: string, spending: SharedSpending, bills: ExpenseSummary[]): void;
  applyExpensePage(groupId: string, page: ExpensePage): void;
  applyMyExpensePage(page: ExpensePage, reset: boolean): void;
  applyActivity(page: ActivityPage): void;
  setResourceRead(key: string, read: ResourceReadState): void;
  markActivityViewed(accountId: string, newestAt: string): void;
  markEventRead(eventId: number): void;
  dismissEvent(eventId: number): void;
  applyConversation(groupId: string, merge: ConversationMerge): void;
  applyUserBlocks(users: Person[]): void;
  setConversationReconcile(groupId: string, status: ConversationReconcileState["status"]): void;
  patch(fn: (state: AppState) => Partial<AppState>): void;
  applyChargePage(page: ChargePage, reset: boolean): void;
  setReceivedTodayCents(cents: number | null): void;
  clearVendorHistory(): void;
  upsertVendorCharge(c: Charge): void;
  setOwnPix(status: OwnPixStatus): void;
  noteCopiedPix(copy: CopiedPix): void;
  forgetCopiedPix(groupId: string, counterpartyId: string, billExpenseId?: string): void;
  dismissCopiedPix(shown: CopiedPix): void;
  reset(): void;
};

const initialData: AppStateData = {
  hydrated: false,
  reads: {},
  lastBootstrapAt: null,
  bootstrapStatus: "idle",
  bootstrapErrorCode: null,
  lastBootstrappedAccountId: null,
  ...initialPeople,
  ...initialGroups,
  ...initialExpenses,
  ...initialSettlements,
  ...initialRooms,
  ...initialConversations,
  ...initialActivity,
};

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      ...initialData,

      applyLedgerBootstrap: (response, knownGroupIds) =>
        set((state) => ({
          ...applyStartUp(state, response, knownGroupIds),
          lastBootstrapAt: new Date().toISOString(),
          bootstrapStatus: "ready",
          bootstrapErrorCode: null,
          lastBootstrappedAccountId: response.me.id,
        })),

      setBootstrapLoading: () =>
        set((state) => ({
          bootstrapStatus: "loading",
          bootstrapErrorCode: state.bootstrapStatus === "error" ? null : state.bootstrapErrorCode,
        })),

      // Failure records why without clearing projections: known-good data
      // stays on screen behind a retryable warning.
      setBootstrapError: (code) => set({ bootstrapStatus: "error", bootstrapErrorCode: code }),

      applyLedgerMetadata: (metas) => set((state) => withLedgerMetadata(state, metas, state.me?.id ?? null)),
      applyLedgerProjection: (projection) => {
        let committed: GroupSnapshot | undefined;
        set((state) => {
          const published = publishGroup(state, projection);
          committed = published.committed;
          return published.change;
        });
        return committed;
      },
      setGroupArchivedAt: (groupId, archivedAt) => set((state) => withArchivedAt(state, groupId, archivedAt)),
      removeGroup: (groupId) => set((state) => withoutGroup(state, groupId)),
      applySharedSpending: (userId, spending, bills) =>
        set((state) => ({
          sharedSpending: { ...state.sharedSpending, [userId]: spending },
          expenses: upsertSummaries(state.expenses, bills),
        })),

      applyExpenseHealth: (health) => set((state) => withExpenseHealth(state, health)),
      applyExpensePage: (groupId, page) => set((state) => withExpensePage(state, groupId, page)),
      applyMyExpensePage: (page, reset) => set((state) => withMyExpensePage(state, page, reset)),
      applyExpenseContext: ({ detail, assignmentRoom }) =>
        set((state) => {
          const change = withExpenseDetail(state, detail, state.me?.id ?? null);
          return change === null ? {} : { ...change, ...withExpenseRoom(state, detail.expense.id, assignmentRoom) };
        }),

      applyOpenAssignmentRooms: (groupId, rooms) =>
        set((state) => (state.groups[groupId] === undefined ? {} : withOpenRooms(state, groupId, rooms))),
      applyAllOpenAssignmentRooms: (rooms, appliesToGroup = () => true) =>
        set((state) => {
          const viewerId = state.me?.id ?? null;
          const accepted = Object.keys(state.groups).filter((id) =>
            isAcceptedMember(state.groups[id].members, viewerId),
          );
          return withAllOpenRooms(state, rooms, accepted, appliesToGroup);
        }),
      applyHostedAssignmentRooms: (rooms) => set((state) => withHostedRooms(state, rooms)),
      applyAssignmentRoomSummaries: (summaries) =>
        set((state) => withRoomSummaries(state, summaries, state.me?.id ?? null)),
      setAssignmentRoomAccess: (entries) => set((state) => withRoomAccess(state, entries)),
      markOpenAssignmentRoomJoined: (groupId, roomId) => set((state) => withRoomJoined(state, groupId, roomId)),

      applySettlementDetail: (settlement) => set((state) => withSettlementDetail(state, settlement)),
      applyChargePage: (page, reset) => set((state) => withChargePage(state, page, reset)),
      upsertVendorCharge: (charge) => set((state) => withCharge(state, charge)),
      setReceivedTodayCents: (cents) =>
        set((state) => ({ chargeSummary: { ...state.chargeSummary, receivedTodayCents: cents } })),
      clearVendorHistory: () => set({ vendorCharges: [], chargeSummary: initialSettlements.chargeSummary }),
      setOwnPix: (ownPix) => set({ ownPix }),
      noteCopiedPix: (copy) => set((state) => ({ copiedPix: withCopy(state.copiedPix, copy) })),
      forgetCopiedPix: (groupId, counterpartyId, billExpenseId) =>
        set((state) => ({ copiedPix: withoutCopy(state.copiedPix, groupId, counterpartyId, billExpenseId) })),
      dismissCopiedPix: (shown) => set((state) => ({ copiedPix: withoutShownCopy(state.copiedPix, shown) })),

      applyConversation: (groupId, merge) =>
        set((state) =>
          withConversation(state, groupId, merge, { id: state.me?.id ?? null, blockedUsers: state.blockedUsers }),
        ),
      applyUserBlocks: (users) =>
        set((state) => ({ blockedUsers: users, ...conversationsAfterBlocks(state, state.blockedUsers, users) })),
      setConversationReconcile: (groupId, status) => set((state) => withReconcileStatus(state, groupId, status)),

      applyActivity: (page) => set((state) => withActivityPage(state, page, state.me?.id ?? null)),
      markActivityViewed: (accountId, newestAt) =>
        set((state) => ({ activityViewedAt: { ...state.activityViewedAt, [accountId]: newestAt } })),
      markEventRead: (eventId) => set((state) => withEventMarked(state, "readIds", eventId)),
      dismissEvent: (eventId) => set((state) => withEventMarked(state, "dismissedIds", eventId)),

      setResourceRead: (key, read) => set((state) => ({ reads: { ...state.reads, [key]: read } })),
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
        groups: Object.fromEntries(
          Object.entries(state.groups).map(([id, group]) => [
            id,
            withoutOpenedIdentity({ ...moneylessSnapshot(group), lastMessage: null }),
          ]),
        ),
        groupOrder: state.groupOrder,
        assignmentRoomsByExpenseId: state.assignmentRoomsByExpenseId,
        openAssignmentRoomsByGroupId: state.openAssignmentRoomsByGroupId,
        hostedAssignmentRooms: state.hostedAssignmentRooms,
        activity: { readIds: state.activity.readIds, dismissedIds: state.activity.dismissedIds },
        activityViewedAt: state.activityViewedAt,
        lastBootstrapAt: state.lastBootstrapAt,
        lastBootstrappedAccountId: state.lastBootstrappedAccountId,
        blockedUsers: state.blockedUsers,
        copiedPix: state.copiedPix.map(
          ({ groupId, counterpartyId, copiedAt, sealedCents, billExpenseId, countedIds }) => ({
            groupId,
            counterpartyId,
            copiedAt,
            sealedCents,
            billExpenseId,
            countedIds,
          }),
        ),
      }),
      merge: (persisted, current) => {
        const cached = persisted as Partial<AppStateData> | undefined;
        return {
          ...current,
          ...cached,
          activity: cached?.activity === undefined ? current.activity : { ...current.activity, ...cached.activity },
          copiedPix: stillWorthAsking(cached?.copiedPix ?? [], Date.now()),
        };
      },
      onRehydrateStorage: () => () => {
        useAppStore.setState({ hydrated: true });
      },
      skipHydration: true,
      // Caches from other versions predate the encrypted ledger: start from the first-run state.
      // zustand rewrites the row afterwards, so their text does not stay on disk.
      migrate: () => initialData,
      version: 13,
    },
  ),
);
