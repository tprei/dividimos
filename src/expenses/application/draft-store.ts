"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ExpenseAllocationIssue } from "@/expenses/domain/allocation-summary";
import { handOverGuestPlace } from "@/expenses/domain/claimed-guest";
import { tellGuestsApart } from "@/expenses/domain/group-guest";
import type { GroupGuest } from "@/ledger/domain/spending";
import { sharesByPerson } from "@/expenses/domain/division";
import { draftFromDetail } from "@/expenses/domain/draft-from-detail";
import { equalBillSplits, fixedBillSplits, percentBillSplits, sameBillSplits } from "@/expenses/domain/edit-bill-split";
import {
  addItem,
  assignItemsEqually,
  divideItem,
  removeItem,
  updateItem,
  withoutOutdatedShares,
} from "@/expenses/domain/edit-items";
import { payAmount, payEvenly, type PayersResult } from "@/expenses/domain/edit-payers";
import {
  emptyDraft,
  isSavedEdit,
  personIdsOf,
  withGroupSelection,
  type DraftChange,
  type DraftHeader,
  type DraftItem,
  type DraftSplit,
  type ExpenseDraft,
  type Guest,
  type PendingCreate,
} from "@/expenses/domain/expense-draft";
import { draftTotalCents } from "@/expenses/domain/expense-total";
import { withPeople, type BillPeople } from "@/expenses/domain/group-people";
import type { ItemDivisionValue } from "@/expenses/domain/item-division";
import type { SpokenExpense } from "@/expenses/domain/parsed-expense";
import {
  startDirectDraft,
  startDraft,
  startSpokenDraft,
  updateHeader,
  withExpenseType,
} from "@/expenses/domain/start-draft";
import type { GroupMember } from "@/groups/domain/group";
import type { ExpenseDetail, ExpenseHeader, ExpenseType } from "@/ledger/domain/expense-record";
import { draftGuestId, newGuestId } from "@/people/domain/guest-look";
import type { Person } from "@/people/domain/person";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import { useAppStore } from "@/store/app-store";

const STORAGE_NAMESPACE = getSupabaseStorageNamespace();

export interface DraftState extends ExpenseDraft {
  currentUser: Person | null;
  pendingCreate: PendingCreate | null;

  setCurrentUser: (user: Person) => void;
  setOccurredOn: (date: string) => void;
  setGroupSelection: (selection: string | null) => void;
  setCreateGroupName: (name: string) => void;
  setPendingCreate: (pending: PendingCreate) => void;
  clearPendingCreate: () => void;
  rotateDraftKey: () => void;
  createExpense: (title: string, expenseType: ExpenseType, merchantName?: string, groupId?: string) => void;
  updateExpense: (updates: Partial<DraftHeader> & { totalAmountInput?: number }) => void;
  /** Turns the draft into a list of items or back into one total. */
  setExpenseType: (expenseType: ExpenseType) => void;

  addParticipant: (user: Person) => void;
  removeParticipant: (userId: string) => void;
  /** Moves the bill to other people at once, and the division starts over. */
  replacePeople: (groupSelection: string | null, people: BillPeople) => void;
  /** The guests of the bill's group are known now, and the bill was already changed. */
  stopAwaitingGuests: () => void;
  addGuest: (name: string, phone?: string) => string;
  /** Brings in a guest the group already has, as the same person. */
  addGroupGuest: (guest: Guest) => void;
  /** Removes a guest and cascades removal to splits and billSplits. */
  removeGuest: (guestId: string) => void;
  replaceGuest: (guestId: string, person: Person) => void;

  addItem: (item: Omit<DraftItem, "id" | "expenseId" | "createdAt">) => void;
  updateItem: (itemId: string, updates: Partial<DraftItem>) => void;
  removeItem: (itemId: string) => void;

  unassignItem: (itemId: string, userId: string) => void;
  /** Splits several items equally among the same people, in one write. */
  assignItemsEqually: (itemIds: string[], userIds: string[]) => void;
  setItemDivision: (itemId: string, value: ItemDivisionValue) => void;

  setPayerFull: (userId: string) => ExpenseAllocationIssue | null;
  splitPaymentEqually: (userIds: string[]) => ExpenseAllocationIssue | null;
  setPayerAmount: (userId: string, amountCents: number) => ExpenseAllocationIssue | null;
  removePayerEntry: (userId: string) => void;

  splitBillEqually: (userIds: string[]) => void;
  splitBillByBasisPoints: (assignments: { userId: string; basisPoints: number }[]) => void;
  splitBillByFixed: (assignments: { userId: string; amountCents: number }[]) => void;

  getGrandTotal: () => number;
  getParticipantTotal: (userId: string) => number;
  hydrateFromVoice: (result: SpokenExpense, groupId?: string) => void;
  /**
   * Initializes a single_amount expense for a DM conversation.
   * Sets the groupId and adds the counterparty as participant.
   */
  createExpenseFromDm: (groupId: string, counterparty: Person) => void;
  /**
   * Hydrates the store from a store-cached expense detail so the wizard can
   * edit it. `members` of the expense's group backfill profiles for user
   * participants whose `user` snapshot is missing.
   */
  hydrateFromDetail: (detail: ExpenseDetail, members: GroupMember[]) => void;
  reset: () => void;
}

/** Edits saved before guests carried their own id get one, or each save would record the same guest under another. */
function withRecordedGuestIds({ expense, guests }: Pick<ExpenseDraft, "expense" | "guests">): ExpenseDraft["guests"] {
  if (!isSavedEdit(expense)) return guests;
  return guests.map((guest) => ({ ...guest, mintedId: guest.remoteId ?? guest.mintedId ?? crypto.randomUUID() }));
}

/** Who a new guest is seen next to: the other guests of the bill and of its group. */
function guestIdsAround(draft: Pick<ExpenseDraft, "expense" | "guests">): string[] {
  return [...draft.guests, ...guestsOfGroup(draft)].map(({ id }) => id);
}

function guestsOfGroup({ expense }: Pick<ExpenseDraft, "expense">): readonly GroupGuest[] {
  return useAppStore.getState().groups[expense?.groupId ?? ""]?.guests ?? [];
}

const NO_DISCOUNT = { discountCents: 0 };

/** Drafts and bills sent before discounts existed are stored without one. */
function withStoredDiscount<Header extends DraftHeader | ExpenseHeader>(stored: Header): Header {
  return { ...NO_DISCOUNT, ...stored };
}

function withSentDiscount({ sent, ...pending }: PendingCreate): PendingCreate {
  return { ...pending, sent: { ...sent, header: withStoredDiscount(sent.header) } };
}

type SharesInput = Pick<ExpenseDraft, "participants" | "guests" | "items" | "splits" | "billSplits">;
const sharesCache = new WeakMap<DraftHeader, { input: SharesInput; shares: Map<string, number> }>();

function cachedShares(draft: ExpenseDraft): Map<string, number> | null {
  const { expense, participants, guests, items, splits, billSplits } = draft;
  const personIds = personIdsOf(draft);
  if (!expense || personIds.length === 0) return null;
  const held = sharesCache.get(expense);
  if (
    held &&
    held.input.participants === participants &&
    held.input.guests === guests &&
    held.input.items === items &&
    held.input.splits === splits &&
    held.input.billSplits === billSplits
  ) {
    return held.shares;
  }
  const shares = sharesByPerson(expense, personIds, items, splits, billSplits);
  sharesCache.set(expense, { input: { participants, guests, items, splits, billSplits }, shares });
  return shares;
}

export function selectCreatePending(state: Pick<DraftState, "pendingCreate">): boolean {
  return state.pendingCreate !== null;
}

function withoutPerson(draft: ExpenseDraft, id: string): DraftChange {
  return {
    splits: draft.splits.filter((split) => split.userId !== id),
    billSplits: draft.billSplits.filter((split) => split.userId !== id),
    payers: draft.payers.filter((payer) => payer.userId !== id),
  };
}

export const useDraftStore = create<DraftState>()(
  persist(
    (set, get) => {
      /** Applies one edit, unless this draft was already sent. */
      const edit = (change: (state: DraftState) => Partial<DraftState> | null): void => {
        const state = get();
        if (state.pendingCreate !== null) return;
        const next = change(state);
        if (next !== null) set(withoutOutdatedShares(state, next));
      };
      const editPayers = (change: (draft: ExpenseDraft) => PayersResult): ExpenseAllocationIssue | null => {
        let issue: ExpenseAllocationIssue | null = null;
        edit((state) => {
          const result = change(state);
          if (result === null) return null;
          if ("payers" in result) return result;
          issue = result.issue;
          return null;
        });
        return issue;
      };
      // The division editor hands its split back on every render, so an equal one must not wake subscribers.
      const editBillSplits = (change: (draft: ExpenseDraft) => DraftSplit[] | null): void =>
        edit((state) => {
          const billSplits = change(state);
          return billSplits === null || sameBillSplits(state.billSplits, billSplits) ? null : { billSplits };
        });

      return {
        ...emptyDraft(),
        currentUser: null,
        pendingCreate: null,

        setCurrentUser: (user) => set({ currentUser: user }),
        setPendingCreate: (pending) => set({ pendingCreate: pending }),
        clearPendingCreate: () => set({ pendingCreate: null }),
        rotateDraftKey: () => set({ draftKey: crypto.randomUUID(), createGroupId: crypto.randomUUID() }),
        reset: () => set({ ...emptyDraft(), pendingCreate: null }),

        setOccurredOn: (date) => edit(() => ({ occurredOn: date })),
        setGroupSelection: (selection) => edit((state) => withGroupSelection(state, selection)),
        setCreateGroupName: (createGroupName) => edit(() => ({ createGroupName })),

        createExpense: (title, expenseType, merchantName, groupId) =>
          edit((state) => startDraft(state.currentUser, { title, expenseType, merchantName, groupId })),
        createExpenseFromDm: (groupId, counterparty) =>
          edit((state) => (state.currentUser ? startDirectDraft(state.currentUser, groupId, counterparty) : null)),
        hydrateFromVoice: (result, groupId) =>
          edit((state) => ({
            ...(state.currentUser ? startSpokenDraft(state.currentUser, result, groupId) : emptyDraft()),
            pendingCreate: null,
          })),
        hydrateFromDetail: (detail, members) => {
          if (get().pendingCreate === null) set(draftFromDetail(detail, members));
        },
        updateExpense: (updates) => edit((state) => updateHeader(state, updates)),
        setExpenseType: (expenseType) => edit((state) => withExpenseType(state, expenseType)),

        addParticipant: (user) =>
          edit((state) =>
            state.participants.some((participant) => participant.id === user.id)
              ? {}
              : { participants: [...state.participants, user] },
          ),
        removeParticipant: (userId) =>
          edit((state) =>
            state.participants.some((participant) => participant.id === userId)
              ? {
                  ...withoutPerson(state, userId),
                  participants: state.participants.filter((participant) => participant.id !== userId),
                }
              : {},
          ),
        replacePeople: (groupSelection, people) => edit((state) => withPeople(state, groupSelection, people)),
        stopAwaitingGuests: () =>
          edit((state) => ({
            awaitsGroupGuests: false,
            guests: tellGuestsApart(state.guests, guestsOfGroup(state)),
          })),
        addGuest: (name, phone) => {
          let id = "";
          edit((state) => {
            const mintedId = newGuestId(guestIdsAround(state), () => crypto.randomUUID());
            id = draftGuestId(mintedId);
            const guest = { id, name, phone, remoteId: null, mintedId };
            return { guests: tellGuestsApart([...state.guests, guest], guestsOfGroup(state)) };
          });
          return id;
        },
        addGroupGuest: (guest) =>
          edit((state) =>
            state.guests.some(({ id }) => id === guest.id) ? null : { guests: [...state.guests, guest] },
          ),
        removeGuest: (guestId) =>
          edit((state) => ({
            ...withoutPerson(state, guestId),
            guests: state.guests.filter((guest) => guest.id !== guestId),
          })),
        replaceGuest: (guestId, person) => {
          const state = get();
          if (state.pendingCreate === null) set(handOverGuestPlace(state, guestId, person));
        },

        addItem: (item) => edit((state) => addItem(state, item)),
        updateItem: (itemId, updates) => edit((state) => updateItem(state, itemId, updates)),
        removeItem: (itemId) => edit((state) => removeItem(state, itemId)),
        unassignItem: (itemId, userId) =>
          edit((state) => ({
            splits: state.splits.filter((split) => !(split.itemId === itemId && split.userId === userId)),
          })),
        assignItemsEqually: (itemIds, userIds) => edit((state) => assignItemsEqually(state, itemIds, userIds)),
        setItemDivision: (itemId, value) => edit((state) => divideItem(state, itemId, value)),

        setPayerFull: (userId) => editPayers((draft) => payEvenly(draft, [userId])),
        splitPaymentEqually: (userIds) => editPayers((draft) => payEvenly(draft, userIds)),
        setPayerAmount: (userId, amountCents) => editPayers((draft) => payAmount(draft, userId, amountCents)),
        removePayerEntry: (userId) =>
          edit((state) => ({ payers: state.payers.filter((payer) => payer.userId !== userId) })),

        splitBillEqually: (userIds) =>
          editBillSplits((draft) =>
            draft.expense && userIds.length > 0 ? equalBillSplits(draft.totalAmountInput, userIds) : null,
          ),
        splitBillByBasisPoints: (assignments) =>
          editBillSplits((draft) => (draft.expense ? percentBillSplits(draft.totalAmountInput, assignments) : null)),
        splitBillByFixed: (assignments) => editBillSplits(() => fixedBillSplits(assignments)),

        getGrandTotal: () => draftTotalCents(get()),
        getParticipantTotal: (userId) => cachedShares(get())?.get(userId) ?? 0,
      };
    },
    {
      name: `dividimos-draft:${STORAGE_NAMESPACE}`,
      storage: createJSONStorage(() => localStorage),
      version: 6,
      migrate: () => ({}),
      merge: (persistedState, currentState) => {
        const merged = { ...currentState, ...(persistedState as Partial<DraftState>) };
        return {
          ...merged,
          expense: merged.expense && withStoredDiscount(merged.expense),
          guests: withRecordedGuestIds(merged),
          pendingCreate: merged.pendingCreate && withSentDiscount(merged.pendingCreate),
          draftKey: merged.pendingCreate?.clientId ?? merged.draftKey,
        };
      },
      partialize: (state) => ({
        expense: state.expense,
        totalAmountInput: state.totalAmountInput,
        participants: state.participants,
        guests: state.guests,
        awaitsGroupGuests: state.awaitsGroupGuests,
        items: state.items,
        payers: state.payers,
        splits: state.splits,
        billSplits: state.billSplits,
        occurredOn: state.occurredOn,
        receiptAccessKey: state.receiptAccessKey,
        groupPick: state.groupPick,
        createGroupName: state.createGroupName,
        draftKey: state.draftKey,
        createGroupId: state.createGroupId,
        pendingCreate: state.pendingCreate,
      }),
    },
  ),
);
