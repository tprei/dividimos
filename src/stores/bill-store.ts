"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";
import { allocateByBasisPoints, allocateByWeights, allocateEvenly, computeServiceFeeCents } from "@/lib/expense-money";
import type { ExpenseAllocationIssue } from "@/lib/expense-money";
import { recomputeDivisionShares } from "@/lib/item-division";
import type { ItemDivisionValue } from "@/lib/item-division";
import type {
  DebtEdge,
  Expense,
  ExpenseItem,
  ExpensePayer,
  ExpenseShare,
  ExpenseType,
  SplitType,
  User,
} from "@/types";
import type { ExpenseDetail, ExpenseHeader, ExpensePayload, GroupMember, UserProfile } from "@/types/ledger";
import type { CreateAttempt } from "@/lib/sync/create-attempt";

const STORAGE_NAMESPACE = getSupabaseStorageNamespace();

export interface ExpenseSplit {
  id: string;
  itemId: string;
  userId: string;
  splitType: SplitType;
  value: number;
  computedAmountCents: number;
}

export interface AmountSplit {
  userId: string;
  splitType: SplitType;
  value: number;
  computedAmountCents: number;
}
import type { VoiceExpenseResult } from "@/lib/voice-expense-parser";
import type { ChatExpenseResult } from "@/lib/chat-expense-parser";

/** A guest participant who doesn't have a Dividimos account yet. */
export interface Guest {
  /** Local ID with "guest_" prefix to distinguish from user IDs. */
  id: string;
  /** Display name entered by the expense creator. */
  name: string;
  /** Phone number from contact picker, used for WhatsApp claim link delivery. */
  phone?: string;
  /** Persisted guest UUID when loaded from server; null for locally-created guests. */
  remoteId: string | null;
}

export interface WizardCreate {
  header: ExpenseHeader;
  payload: ExpensePayload;
  target:
    | { kind: "existing"; groupId: string }
    | { kind: "create"; groupId: string; ownerId: string; groupName: string; memberIds: string[] };
}

type GroupChoice = Pick<ExpenseState, "groupPick" | "createGroupEnabled" | "createGroupName">;
export type GroupPick = "create" | "dm";

export const DEFAULT_GROUP_CHOICE: GroupChoice = {
  groupPick: null,
  createGroupEnabled: true,
  createGroupName: "",
};

function isGroupPick(selection: string | null): selection is GroupPick {
  return selection === "create" || selection === "dm";
}

export function groupIdOfSelection(selection: string | null): string | null {
  return selection === null || isGroupPick(selection) ? null : selection;
}

export interface ExpenseState {
  currentUser: User | null;
  expense: Expense | null;
  /** User-entered total for single_amount expenses (before computing shares). */
  totalAmountInput: number;
  participants: User[];
  /** Guest participants who don't have Dividimos accounts yet. */
  guests: Guest[];
  items: ExpenseItem[];
  payers: ExpensePayer[];
  /** Per-item split assignments (itemized wizard). */
  splits: ExpenseSplit[];
  /** Whole-expense split assignments (single_amount wizard). */
  billSplits: AmountSplit[];
  /** Wizard "Data" input (YYYY-MM-DD); null until the wizard sets it. */
  occurredOn: string | null;
  draftKey: string;
  /** Receipt access key attached to this draft, or null for nonreceipt expenses. */
  receiptAccessKey: string | null;
  groupPick: GroupPick | null;
  createGroupEnabled: boolean;
  createGroupName: string;
  pendingCreate: CreateAttempt<WizardCreate> | null;

  setCurrentUser: (user: User) => void;
  setOccurredOn: (date: string) => void;
  setReceiptAccessKey: (receiptAccessKey: string | null) => void;
  setGroupSelection: (selection: string | null) => void;
  setCreateGroupEnabled: (enabled: boolean) => void;
  setCreateGroupName: (name: string) => void;
  setPendingCreate: (pending: CreateAttempt<WizardCreate>) => void;
  clearPendingCreate: () => void;
  rotateDraftKey: () => void;
  createExpense: (title: string, expenseType: ExpenseType, merchantName?: string, groupId?: string) => void;
  updateExpense: (updates: Partial<Expense> & { totalAmountInput?: number }) => void;
  setExpenseType: (expenseType: ExpenseType) => void;

  addParticipant: (user: User) => void;
  removeParticipant: (userId: string) => void;
  addGuest: (name: string, phone?: string) => string;
  /** Removes a guest and cascades removal to splits and billSplits. */
  removeGuest: (guestId: string) => void;
  /** Updates a guest's display name. */
  updateGuest: (guestId: string, name: string) => void;

  addItem: (item: Omit<ExpenseItem, "id" | "expenseId" | "createdAt">) => void;
  updateItem: (itemId: string, updates: Partial<ExpenseItem>) => void;
  removeItem: (itemId: string) => void;

  assignItem: (itemId: string, userId: string, splitType: SplitType, value: number) => void;
  unassignItem: (itemId: string, userId: string) => void;
  splitItemEqually: (itemId: string, userIds: string[]) => void;
  /** Splits several items equally among the same people, in one write. */
  assignItemsEqually: (itemIds: string[], userIds: string[]) => void;
  setItemDivision: (itemId: string, value: ItemDivisionValue) => void;

  setPayerFull: (userId: string) => PayerMutationResult;
  splitPaymentEqually: (userIds: string[]) => PayerMutationResult;
  setPayerAmount: (userId: string, amountCents: number) => PayerMutationResult;
  removePayerEntry: (userId: string) => void;

  splitBillEqually: (userIds: string[]) => void;
  splitBillByBasisPoints: (assignments: { userId: string; basisPoints: number }[]) => void;
  splitBillByFixed: (assignments: { userId: string; amountCents: number }[]) => void;

  getGrandTotal: () => number;
  /**
   * Computes final ExpenseShare[] from current splits/billSplits.
   * Used when activating an expense to send to the server.
   */
  getExpenseShares: () => ExpenseShare[];
  /**
   * Returns true when the current splits and payers would produce zero debt
   * edges — i.e. everyone already owes nothing because each person paid
   * exactly what they consumed.
   */
  wouldProduceNoEdges: () => boolean;
  getParticipantTotal: (userId: string) => number;
  hydrateFromVoice: (result: VoiceExpenseResult, groupId?: string) => void;
  /**
   * Initializes a single_amount expense for a DM conversation.
   * Sets the groupId and adds the counterparty as participant.
   */
  createExpenseFromDm: (groupId: string, counterparty: User) => void;
  /**
   * Hydrates the store from an AI-parsed chat expense draft.
   * Pre-fills title, amount, type, items, and participants for wizard editing.
   */
  hydrateFromChatDraft: (result: ChatExpenseResult, groupId: string, counterparty: User) => void;
  /**
   * Hydrates the store from a store-cached expense detail so the wizard can
   * edit it. `members` of the expense's group backfill profiles for user
   * participants whose `user` snapshot is missing.
   */
  hydrateFromDetail: (detail: ExpenseDetail, members: GroupMember[]) => void;
  reset: () => void;
}

let nextId = 1;
function generateId(): string {
  return `local_${Date.now()}_${nextId++}`;
}

type PayerMutationResult = ExpenseAllocationIssue | null;

function getGrandTotalFor(
  expense: Expense | null,
  items: readonly ExpenseItem[],
  totalAmountInput: number,
): number {
  if (!expense) return 0;
  if (expense.expenseType === "single_amount") return totalAmountInput;

  const itemsTotal = items.reduce((sum, item) => sum + item.totalPriceCents, 0);
  const feeResult = computeServiceFeeCents(itemsTotal, expense.serviceFeeBasisPoints);
  return itemsTotal + (feeResult.ok ? feeResult.value : 0) + expense.fixedFees;
}


function recalculateItemizedExpense(
  expense: Expense | null,
  items: readonly ExpenseItem[],
  updatedAt: string,
): Expense | null {
  if (!expense || expense.expenseType === "single_amount") return expense;

  return {
    ...expense,
    totalAmount: items.reduce((sum, item) => sum + item.totalPriceCents, 0),
    updatedAt,
  };
}

function validatePayerCandidates(
  state: Pick<ExpenseState, "participants">,
  userIds: readonly string[],
): PayerMutationResult {
  const eligibleUserIds = new Set(state.participants.map((participant) => participant.id));
  const seenUserIds = new Set<string>();

  for (let payerIndex = 0; payerIndex < userIds.length; payerIndex += 1) {
    const userId = userIds[payerIndex];
    if (!eligibleUserIds.has(userId)) {
      return { code: "ineligible_payer", payerIndex };
    }
    if (seenUserIds.has(userId)) {
      return { code: "duplicate_payer", payerIndex };
    }
    seenUserIds.add(userId);
  }

  return null;
}

/**
 * Pure function that computes each participant's consumption in centavos.
 * Shared by selectPreviewDebts, getExpenseShares, wouldProduceNoEdges, and getParticipantTotal.
 */
export function computeConsumption(
  expense: Expense,
  allPersonIds: string[],
  items: ExpenseItem[],
  splits: ExpenseSplit[],
  billSplits: AmountSplit[],
): Map<string, number> {
  const consumption = new Map<string, number>();
  for (const id of allPersonIds) {
    consumption.set(id, 0);
  }

  if (expense.expenseType === "single_amount") {
    for (const bs of billSplits) {
      consumption.set(bs.userId, (consumption.get(bs.userId) || 0) + bs.computedAmountCents);
    }
  } else {
    const itemsTotal = items.reduce((sum, i) => sum + i.totalPriceCents, 0);
    for (const split of splits) {
      consumption.set(split.userId, (consumption.get(split.userId) || 0) + split.computedAmountCents);
    }
    if (expense.serviceFeeBasisPoints > 0 && itemsTotal > 0) {
      const feeResult = computeServiceFeeCents(itemsTotal, expense.serviceFeeBasisPoints);
      const totalServiceFee = feeResult.ok ? feeResult.value : 0;
      const weights = allPersonIds.map((id) => consumption.get(id) || 0);
      const feesRes = allocateByWeights(totalServiceFee, weights);
      if (!feesRes.ok) return consumption;
      const fees = feesRes.value;
      allPersonIds.forEach((id, i) => {
        consumption.set(id, (consumption.get(id) || 0) + fees[i]);
      });
    }
    if (expense.fixedFees > 0) {
      const feesRes = allocateEvenly(expense.fixedFees, allPersonIds.length);
      if (!feesRes.ok) return consumption;
      const fees = feesRes.value;
      allPersonIds.forEach((id, i) => {
        consumption.set(id, (consumption.get(id) || 0) + fees[i]);
      });
    }
  }

  return consumption;
}

/**
 * Memoized wrapper around computeConsumption.
 *
 * Outer key: the expense object reference (WeakMap invalidates automatically
 * when expense is replaced via createExpense / hydrateFromDetail / reset).
 * Inner key: reference tuple of the five mutable slices so mutations to
 * participants/guests/items/splits/billSplits also bust the cache.
 */
type InnerCacheKey = {
  participants: User[];
  guests: Guest[];
  items: ExpenseItem[];
  splits: ExpenseSplit[];
  billSplits: AmountSplit[];
};
type CacheEntry = { key: InnerCacheKey; result: Map<string, number> };
const _consumptionCache = new WeakMap<Expense, CacheEntry>();

function getCachedConsumption(state: ExpenseState): Map<string, number> | null {
  const { expense, participants, guests, items, splits, billSplits } = state;
  if (!expense) return null;

  const allPersonIds = [...participants.map((p) => p.id), ...guests.map((g) => g.id)];
  if (allPersonIds.length === 0) return null;

  const existing = _consumptionCache.get(expense);
  if (
    existing &&
    existing.key.participants === participants &&
    existing.key.guests === guests &&
    existing.key.items === items &&
    existing.key.splits === splits &&
    existing.key.billSplits === billSplits
  ) {
    return existing.result;
  }

  const result = computeConsumption(expense, allPersonIds, items, splits, billSplits);
  _consumptionCache.set(expense, { key: { participants, guests, items, splits, billSplits }, result });
  return result;
}

/** Exported for testing — returns true when cache holds a valid entry for the current expense. */
export function _testGetCacheState() {
  const expense = useBillStore.getState().expense;
  return { hasCachedResult: expense !== null && _consumptionCache.has(expense) };
}

export function selectCreatePending(state: Pick<ExpenseState, "pendingCreate">): boolean {
  return state.pendingCreate?.sent != null;
}

/**
 * Pure selector: computes preview debts from store state without mutating anything.
 * Replaces the old computeLedger action.
 */
export function selectPreviewDebts(state: ExpenseState): DebtEdge[] {
  const { expense, participants, guests, payers } = state;
  const consumption = getCachedConsumption(state);
  if (!expense || !consumption) return [];

  const allPersonIds = [...participants.map((p) => p.id), ...guests.map((g) => g.id)];
  const payment = new Map<string, number>();
  for (const id of allPersonIds) {
    payment.set(id, 0);
  }

  for (const payer of payers) {
    payment.set(payer.userId, (payment.get(payer.userId) || 0) + payer.amountCents);
  }

  const debtors: { id: string; amount: number }[] = [];
  const creditors: { id: string; amount: number }[] = [];

  for (const id of allPersonIds) {
    const net = (payment.get(id) || 0) - (consumption.get(id) || 0);
    if (net < 0) debtors.push({ id, amount: Math.abs(net) });
    if (net > 0) creditors.push({ id, amount: net });
  }

  debtors.sort((a, b) => b.amount - a.amount);
  creditors.sort((a, b) => b.amount - a.amount);

  const debts: DebtEdge[] = [];
  let di = 0;
  let ci = 0;

  while (di < debtors.length && ci < creditors.length) {
    const transfer = Math.min(debtors[di].amount, creditors[ci].amount);
    if (transfer <= 0) break;

    debts.push({
      fromUserId: debtors[di].id,
      toUserId: creditors[ci].id,
      amountCents: transfer,
    });

    debtors[di].amount -= transfer;
    creditors[ci].amount -= transfer;

    if (debtors[di].amount <= 0) di++;
    if (creditors[ci].amount <= 0) ci++;
  }

  return debts;
}

function profileToUser(profile: UserProfile | null, userId: string): User {
  return {
    id: profile?.id ?? userId,
    email: "",
    handle: profile?.handle ?? "",
    name: profile?.name ?? "Alguém",
    avatarUrl: profile?.avatarUrl ?? undefined,
    onboarded: true,
    createdAt: "",
  };
}

type WizardHydrationState = Pick<
  ExpenseState,
  | "expense"
  | "totalAmountInput"
  | "participants"
  | "guests"
  | "items"
  | "payers"
  | "splits"
  | "billSplits"
  | "occurredOn"
>;

function detailToWizardState(
  detail: ExpenseDetail,
  members: GroupMember[],
): WizardHydrationState {
  const record = detail.expense;
  const current = detail.current;
  const payload = current.payload;

  const localIdByIndex = new Map<number, string>();
  const participants: User[] = [];
  const guests: Guest[] = [];
  for (const participant of detail.participants) {
    const ref = payload.participants[participant.participantIndex];
    if (participant.kind === "user") {
      const userId = ref?.kind === "user" ? ref.userId : "";
      const profile =
        participant.user ?? members.find((m) => m.userId === userId)?.user ?? null;
      participants.push(profileToUser(profile, userId));
      localIdByIndex.set(participant.participantIndex, profile?.id ?? userId);
    } else {
      const guestId =
        participant.guest?.id ?? (ref?.kind === "guest" ? ref.guestId : null);
      const displayName =
        participant.guest?.displayName ?? (ref?.kind === "guest" ? ref.displayName : "Convidado");
      if (!guestId) continue;
      guests.push({ id: guestId, name: displayName, remoteId: guestId });
      localIdByIndex.set(participant.participantIndex, guestId);
    }
  }

  const items: ExpenseItem[] = payload.items.map((item) => ({
    id: generateId(),
    expenseId: record.id,
    description: item.description,
    quantity: item.quantityMilliunits,
    unitPriceCents: item.unitPriceCents,
    totalPriceCents: item.totalPriceCents,
    icon: item.icon,
    createdAt: current.createdAt,
  }));

  const payers: ExpensePayer[] = payload.payers.flatMap((payer) => {
    const userId = localIdByIndex.get(payer.participantIndex);
    return userId ? [{ expenseId: record.id, userId, amountCents: payer.amountCents }] : [];
  });

  // Reopens the control the author used. Versions written before the method
  // was recorded fall back to fixed amounts, which is what they effectively
  // were: only the cents survived.
  const authoredMethod: SplitType = payload.splitMethod ?? "fixed";
  const billSplits: AmountSplit[] =
    current.expenseType === "single_amount"
      ? detail.participants.flatMap((participant) => {
          const userId = localIdByIndex.get(participant.participantIndex);
          if (!userId) return [];
          const totalCents = current.totalCents || 0;
          const value =
            authoredMethod === "percentage" && totalCents > 0
              ? (participant.shareCents / totalCents) * 100
              : authoredMethod === "equal"
                ? 100 / detail.participants.length
                : participant.shareCents;
          return [{
            userId,
            splitType: authoredMethod,
            value,
            computedAmountCents: participant.shareCents,
          }];
        })
      : [];

  let splits: ExpenseSplit[] = [];
  if (current.expenseType === "itemized") {
    const allPersonIds = [...participants.map((p) => p.id), ...guests.map((g) => g.id)];
    if (payload.itemAssignments) {
      splits = payload.itemAssignments.flatMap((row) => {
        const item = items[row.itemIndex];
        const userId = localIdByIndex.get(row.participantIndex);
        if (!item || !userId) return [];
        return [{
          id: generateId(),
          itemId: item.id,
          userId,
          splitType: "fixed" as SplitType,
          value: row.amountCents,
          computedAmountCents: row.amountCents,
        }];
      });
    } else if (allPersonIds.length > 0) {
      for (const item of items) {
        const perPerson = Math.floor(item.totalPriceCents / allPersonIds.length);
        const remainder = item.totalPriceCents - perPerson * allPersonIds.length;
        allPersonIds.forEach((userId, idx) => {
          splits.push({
            id: generateId(),
            itemId: item.id,
            userId,
            splitType: "equal",
            value: 100 / allPersonIds.length,
            computedAmountCents: perPerson + (idx < remainder ? 1 : 0),
          });
        });
      }
    }
  }

  return {
    expense: {
      id: record.id,
      groupId: record.groupId,
      creatorId: record.creatorId,
      title: current.title,
      merchantName: current.merchantName ?? undefined,
      expenseType: current.expenseType,
      totalAmount: current.totalCents,
      serviceFeePercent: current.serviceFeeBasisPoints / 100,
      serviceFeeBasisPoints: current.serviceFeeBasisPoints,
      fixedFees: current.fixedFeeCents,
      createdAt: record.createdAt,
      updatedAt: current.createdAt,
    },
    totalAmountInput: current.expenseType === "single_amount" ? current.totalCents : 0,
    participants,
    guests,
    items,
    payers,
    splits,
    billSplits,
    occurredOn: record.occurredOn,
  };
}

/**
 * Writes bill splits only when they actually differ.
 *
 * The division UI recomputes an allocation on every render and hands it back
 * to the store. Without this guard a mount, or a re-render triggered by
 * something else entirely, republishes an identical array and wakes every
 * subscriber; worse, it marks a hydrated custom split as freshly authored.
 */
function sameBillSplits(a: AmountSplit[], b: AmountSplit[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((split, index) => {
    const other = b[index];
    return (
      split.userId === other.userId &&
      split.splitType === other.splitType &&
      split.value === other.value &&
      split.computedAmountCents === other.computedAmountCents
    );
  });
}

function commitBillSplits(
  set: (partial: Partial<ExpenseState>) => void,
  get: () => ExpenseState,
  billSplits: AmountSplit[],
): void {
  if (sameBillSplits(get().billSplits, billSplits)) return;
  set({ billSplits });
}

export const useBillStore = create<ExpenseState>()(
  persist(
    (set, get) => ({
      currentUser: null,
      expense: null,
      totalAmountInput: 0,
      participants: [],
      guests: [],
      items: [],
      payers: [],
      splits: [],
      billSplits: [],
      occurredOn: null,
      draftKey: crypto.randomUUID(),
      receiptAccessKey: null,
      ...DEFAULT_GROUP_CHOICE,
      pendingCreate: null,

      setCurrentUser: (user) => set({ currentUser: user }),
      setOccurredOn: (date) => {
        if (get().pendingCreate?.sent) return;
        set({ occurredOn: date });
      },
      setReceiptAccessKey: (receiptAccessKey) => {
        if (get().pendingCreate?.sent) return;
        set({ receiptAccessKey });
      },
      setGroupSelection: (selection) => {
        if (get().pendingCreate?.sent) return;
        const groupPick = isGroupPick(selection) ? selection : null;
        const groupId = groupIdOfSelection(selection) ?? "";
        set((state) => ({
          groupPick,
          expense: state.expense ? { ...state.expense, groupId, updatedAt: new Date().toISOString() } : null,
        }));
      },
      setCreateGroupEnabled: (createGroupEnabled) => {
        if (get().pendingCreate?.sent) return;
        set({ createGroupEnabled });
      },
      setCreateGroupName: (createGroupName) => {
        if (get().pendingCreate?.sent) return;
        set({ createGroupName });
      },
  createExpense: (title, expenseType, merchantName, groupId) => {
    if (get().pendingCreate?.sent) return;
    const now = new Date().toISOString();
    const expense: Expense = {
      id: generateId(),
      groupId: groupId || "",
      creatorId: get().currentUser?.id || "",
      expenseType,
      title,
      merchantName,
      totalAmount: 0,
      serviceFeePercent: expenseType === "itemized" ? 10 : 0,
      serviceFeeBasisPoints: expenseType === "itemized" ? 1000 : 0,
      fixedFees: 0,
      createdAt: now,
      updatedAt: now,
    };
    const currentUser = get().currentUser;
    set({
      expense,
      totalAmountInput: 0,
      participants: currentUser ? [currentUser] : [],
      guests: [],
      items: [],
      payers: [],
      splits: [],
      billSplits: [],
      occurredOn: null,
      draftKey: crypto.randomUUID(),
      receiptAccessKey: null,
      ...DEFAULT_GROUP_CHOICE,
    });
  },

  updateExpense: (updates) => {
    if (get().pendingCreate?.sent) return;
    set((state) => {
      const expense = state.expense;
      if (!expense) return {};

      const { totalAmountInput, ...expenseUpdates } = updates;
      // A percent update without a paired basis-points update would leave
      // serviceFeeBasisPoints silently stale (still reflecting the old
      // rate), and every fee-amount computation reads only the basis
      // points field. Derive it here so callers can never desync the two.
      const derivedBasisPoints =
        expenseUpdates.serviceFeePercent !== undefined && expenseUpdates.serviceFeeBasisPoints === undefined
          ? { serviceFeeBasisPoints: Math.round(expenseUpdates.serviceFeePercent * 100) }
          : {};
      const nextExpense: Expense = {
        ...expense,
        ...expenseUpdates,
        ...derivedBasisPoints,
        updatedAt: new Date().toISOString(),
      };
      const nextTotalAmountInput =
        totalAmountInput === undefined ? state.totalAmountInput : totalAmountInput;
      const totalChanged =
        nextExpense.expenseType !== expense.expenseType ||
        getGrandTotalFor(expense, state.items, state.totalAmountInput) !==
          getGrandTotalFor(nextExpense, state.items, nextTotalAmountInput);

      return {
        expense: nextExpense,
        ...(totalAmountInput === undefined ? {} : { totalAmountInput }),
        ...(totalChanged ? { payers: [] } : {}),
      };
    });
  },

  setExpenseType: (expenseType) => {
    if (get().pendingCreate?.sent) return;
    set((state) => {
      const expense = state.expense;
      if (!expense || expense.expenseType === expenseType) return {};

      const updatedAt = new Date().toISOString();
      if (expenseType === "single_amount") {
        return {
          expense: {
            ...expense,
            expenseType,
            serviceFeePercent: 0,
            serviceFeeBasisPoints: 0,
            fixedFees: 0,
            updatedAt,
          },
          items: [],
          splits: [],
          payers: [],
        };
      }

      return {
        expense: {
          ...expense,
          expenseType,
          serviceFeePercent: 10,
          serviceFeeBasisPoints: 1000,
          updatedAt,
        },
        totalAmountInput: 0,
        billSplits: [],
        payers: [],
      };
    });
  },

  addParticipant: (user) => {
    if (get().pendingCreate?.sent) return;
    set((state) => {
      if (state.participants.some((participant) => participant.id === user.id)) {
        return {};
      }
      return { participants: [...state.participants, user] };
    });
  },

  removeParticipant: (userId) => {
    if (get().pendingCreate?.sent) return;
    set((state) => {
      if (!state.participants.some((participant) => participant.id === userId)) {
        return {};
      }

      return {
        participants: state.participants.filter((participant) => participant.id !== userId),
        splits: state.splits.filter((split) => split.userId !== userId),
        billSplits: state.billSplits.filter((split) => split.userId !== userId),
        payers: state.payers.filter((payer) => payer.userId !== userId),
      };
    });
  },

  addGuest: (name, phone) => {
    if (get().pendingCreate?.sent) return "";
    const id = `guest_${generateId()}`;
    const guest: Guest = { id, name, phone, remoteId: null };
    set((state) => ({ guests: [...state.guests, guest] }));
    return id;
  },

  removeGuest: (guestId) => {
    if (get().pendingCreate?.sent) return;
    set((state) => ({
      guests: state.guests.filter((guest) => guest.id !== guestId),
      splits: state.splits.filter((split) => split.userId !== guestId),
      billSplits: state.billSplits.filter((split) => split.userId !== guestId),
      payers: state.payers.filter((payer) => payer.userId !== guestId),
    }));
  },

  updateGuest: (guestId, name) => {
    if (get().pendingCreate?.sent) return;
    set({
      guests: get().guests.map((g) => (g.id === guestId ? { ...g, name } : g)),
    });
  },

  addItem: (item) => {
    if (get().pendingCreate?.sent) return;
    set((state) => {
      const now = new Date().toISOString();
      const expenseItem: ExpenseItem = {
        ...item,
        id: generateId(),
        expenseId: state.expense?.id || "",
        createdAt: now,
      };
      const items = [...state.items, expenseItem];
      const expense = recalculateItemizedExpense(state.expense, items, now);
      const totalChanged =
        getGrandTotalFor(state.expense, state.items, state.totalAmountInput) !==
        getGrandTotalFor(expense, items, state.totalAmountInput);

      return {
        items,
        expense,
        ...(totalChanged ? { payers: [] } : {}),
      };
    });
  },

  updateItem: (itemId, updates) => {
    if (get().pendingCreate?.sent) return;
    set((state) => {
      const existingItem = state.items.find((item) => item.id === itemId);
      if (!existingItem) return {};

      const updatedItem = { ...existingItem, ...updates };
      const items = state.items.map((item) => (item.id === itemId ? updatedItem : item));
      let splits = state.splits;
      if (existingItem.totalPriceCents !== updatedItem.totalPriceCents) {
        const itemSplits = state.splits.filter((split) => split.itemId === itemId);
        const splitType = itemSplits[0]?.splitType;
        if (
          splitType &&
          splitType !== "fixed" &&
          itemSplits.every((split) => split.splitType === splitType)
        ) {
          const value: ItemDivisionValue = {
            mode: splitType === "percentage" ? "percent" : splitType,
            shares: itemSplits.map((split) => ({
              participantId: split.userId,
              cents: split.computedAmountCents,
              ...(splitType === "percentage"
                ? { basisPoints: Math.round(split.value * 100) }
                : {}),
            })),
          };
          const recomputed = recomputeDivisionShares(value, updatedItem.totalPriceCents);
          const nextItemSplits = itemSplits.map((split, index) => {
            const share = recomputed.shares[index];
            return {
              ...split,
              value:
                splitType === "percentage"
                  ? (share.basisPoints ?? 0) / 100
                  : 100 / recomputed.shares.length,
              computedAmountCents: share.cents,
            };
          });
          splits = [...state.splits.filter((split) => split.itemId !== itemId), ...nextItemSplits];
        }
      }

      const expense = recalculateItemizedExpense(
        state.expense,
        items,
        new Date().toISOString(),
      );
      const totalChanged =
        getGrandTotalFor(state.expense, state.items, state.totalAmountInput) !==
        getGrandTotalFor(expense, items, state.totalAmountInput);

      return {
        items,
        expense,
        splits,
        ...(totalChanged ? { payers: [] } : {}),
      };
    });
  },

  removeItem: (itemId) => {
    if (get().pendingCreate?.sent) return;
    set((state) => {
      if (!state.items.some((item) => item.id === itemId)) return {};

      const items = state.items.filter((item) => item.id !== itemId);
      const expense = recalculateItemizedExpense(
        state.expense,
        items,
        new Date().toISOString(),
      );
      const totalChanged =
        getGrandTotalFor(state.expense, state.items, state.totalAmountInput) !==
        getGrandTotalFor(expense, items, state.totalAmountInput);

      return {
        items,
        expense,
        splits: state.splits.filter((split) => split.itemId !== itemId),
        ...(totalChanged ? { payers: [] } : {}),
      };
    });
  },

  assignItem: (itemId, userId, splitType, value) => {
    if (get().pendingCreate?.sent) return;
    const existing = get().splits.find(
      (s) => s.itemId === itemId && s.userId === userId,
    );
    const item = get().items.find((i) => i.id === itemId);
    if (!item) return;

    let computedAmountCents = 0;
    if (splitType === "fixed") {
      computedAmountCents = value;
    } else if (splitType === "percentage") {
      computedAmountCents = Math.round((item.totalPriceCents * value) / 100);
    }

    if (existing) {
      set({
        splits: get().splits.map((s) =>
          s.itemId === itemId && s.userId === userId
            ? { ...s, splitType, value, computedAmountCents }
            : s,
        ),
      });
    } else {
      const split: ExpenseSplit = {
        id: generateId(),
        itemId,
        userId,
        splitType,
        value,
        computedAmountCents,
      };
      set({ splits: [...get().splits, split] });
    }
  },

  unassignItem: (itemId, userId) => {
    if (get().pendingCreate?.sent) return;
    set({
      splits: get().splits.filter(
        (s) => !(s.itemId === itemId && s.userId === userId),
      ),
    });
  },

  splitItemEqually: (itemId, userIds) => {
    if (get().pendingCreate?.sent) return;
    const item = get().items.find((i) => i.id === itemId);
    if (!item || userIds.length === 0) return;

    const perPerson = Math.floor(item.totalPriceCents / userIds.length);
    const remainder = item.totalPriceCents - perPerson * userIds.length;

    const existingOther = get().splits.filter((s) => s.itemId !== itemId);
    const newSplits: ExpenseSplit[] = userIds.map((userId, idx) => ({
      id: generateId(),
      itemId,
      userId,
      splitType: "equal" as SplitType,
      value: 100 / userIds.length,
      computedAmountCents: perPerson + (idx < remainder ? 1 : 0),
    }));

    set({ splits: [...existingOther, ...newSplits] });
  },
  assignItemsEqually: (itemIds, userIds) => {
    if (get().pendingCreate?.sent) return;
    if (itemIds.length === 0 || userIds.length === 0) return;
    const targeted = new Set(itemIds);
    const known = get().items.filter((item) => targeted.has(item.id));
    if (known.length === 0) return;

    const keptSplits = get().splits.filter((split) => !targeted.has(split.itemId));
    const created: ExpenseSplit[] = [];
    for (const item of known) {
      const perPerson = Math.floor(item.totalPriceCents / userIds.length);
      const remainder = item.totalPriceCents - perPerson * userIds.length;
      userIds.forEach((userId, index) => {
        created.push({
          id: generateId(),
          itemId: item.id,
          userId,
          splitType: "equal" as SplitType,
          value: 100 / userIds.length,
          computedAmountCents: perPerson + (index < remainder ? 1 : 0),
        });
      });
    }

    // One write for the whole batch: assigning fifty rows should not wake
    // every subscriber fifty times.
    set({ splits: [...keptSplits, ...created] });
  },
  setItemDivision: (itemId, value) => {
    if (get().pendingCreate?.sent) return;
    set((state) => {
      if (!state.items.some((item) => item.id === itemId) || value.shares.length === 0) {
        return {};
      }
      const memberIds = new Set<string>([
        ...state.participants.map((participant) => participant.id),
        ...state.guests.map((guest) => guest.id),
      ]);

      if (value.shares.some((share) => !memberIds.has(share.participantId))) {
        return {};
      }

      const splitType: SplitType = value.mode === "percent" ? "percentage" : value.mode;
      const splitsForItem: ExpenseSplit[] = value.shares.map((share) => {
        let splitValue = share.cents;
        if (value.mode === "equal") splitValue = 100 / value.shares.length;
        if (value.mode === "percent") splitValue = (share.basisPoints ?? 0) / 100;
        return {
          id: generateId(),
          itemId,
          userId: share.participantId,
          splitType,
          value: splitValue,
          computedAmountCents: share.cents,
        };
      });
      return {
        splits: [
          ...state.splits.filter((split) => split.itemId !== itemId),
          ...splitsForItem,
        ],
      };
    });
  },

  setPayerFull: (userId) => {
    if (get().pendingCreate?.sent) return null;
    const state = get();
    const expense = state.expense;
    if (!expense) return null;

    const issue = validatePayerCandidates(state, [userId]);
    if (issue) return issue;

    set({
      payers: [{
        expenseId: expense.id,
        userId,
        amountCents: state.getGrandTotal(),
      }],
    });
    return null;
  },

  splitPaymentEqually: (userIds) => {
    if (get().pendingCreate?.sent) return null;
    const state = get();
    const expense = state.expense;
    if (!expense || userIds.length === 0) return null;

    const issue = validatePayerCandidates(state, userIds);
    if (issue) return issue;

    const grandTotal = state.getGrandTotal();
    const perPerson = Math.floor(grandTotal / userIds.length);
    const remainder = grandTotal - perPerson * userIds.length;
    const payers: ExpensePayer[] = userIds.map((userId, index) => ({
      expenseId: expense.id,
      userId,
      amountCents: perPerson + (index < remainder ? 1 : 0),
    }));
    set({ payers });
    return null;
  },

  setPayerAmount: (userId, amountCents) => {
    if (get().pendingCreate?.sent) return null;
    const state = get();
    const expense = state.expense;
    if (!expense) return null;

    const issue = validatePayerCandidates(state, [userId]);
    if (issue) return issue;

    const existing = state.payers.find((payer) => payer.userId === userId);
    if (existing) {
      set({
        payers: state.payers.map((payer) =>
          payer.userId === userId ? { ...payer, amountCents } : payer,
        ),
      });
    } else {
      set({
        payers: [...state.payers, { expenseId: expense.id, userId, amountCents }],
      });
    }
    return null;
  },

  removePayerEntry: (userId) => {
    if (get().pendingCreate?.sent) return;
    set((state) => ({
      payers: state.payers.filter((payer) => payer.userId !== userId),
    }));
  },

  splitBillEqually: (userIds) => {
    if (get().pendingCreate?.sent) return;
    const expense = get().expense;
    if (!expense || userIds.length === 0) return;
    const total = get().totalAmountInput;
    const perPerson = Math.floor(total / userIds.length);
    const remainder = total - perPerson * userIds.length;
    const billSplits: AmountSplit[] = userIds.map((userId, idx) => ({
      userId,
      splitType: "equal" as SplitType,
      value: 100 / userIds.length,
      computedAmountCents: perPerson + (idx < remainder ? 1 : 0),
    }));
    commitBillSplits(set, get, billSplits);
  },

  splitBillByBasisPoints: (assignments) => {
    if (get().pendingCreate?.sent) return;
    if (!get().expense) return;
    const basisPoints = assignments.map((assignment) => assignment.basisPoints);
    if (basisPoints.reduce((sum, value) => sum + value, 0) !== 10_000) return;
    const allocation = allocateByBasisPoints(get().totalAmountInput, basisPoints);
    if (!allocation.ok) return;
    const billSplits: AmountSplit[] = assignments.map((assignment, index) => ({
      userId: assignment.userId,
      splitType: "percentage" as SplitType,
      value: assignment.basisPoints / 100,
      computedAmountCents: allocation.value[index],
    }));
    commitBillSplits(set, get, billSplits);
  },

  splitBillByFixed: (assignments) => {
    if (get().pendingCreate?.sent) return;
    const billSplits: AmountSplit[] = assignments.map((a) => ({
      userId: a.userId,
      splitType: "fixed" as SplitType,
      value: a.amountCents,
      computedAmountCents: a.amountCents,
    }));
    commitBillSplits(set, get, billSplits);
  },

  getGrandTotal: () => {
    const { expense, items, totalAmountInput } = get();
    return getGrandTotalFor(expense, items, totalAmountInput);
  },

  wouldProduceNoEdges: () => {
    const state = get();
    const { expense, participants, guests, payers } = state;
    const consumption = getCachedConsumption(state);
    if (!expense || !consumption) return true;

    const allPersonIds = [...participants.map((p) => p.id), ...guests.map((g) => g.id)];
    const payment = new Map<string, number>();
    for (const id of allPersonIds) {
      payment.set(id, 0);
    }

    for (const payer of payers) {
      payment.set(payer.userId, (payment.get(payer.userId) || 0) + payer.amountCents);
    }

    for (const id of allPersonIds) {
      const net = (payment.get(id) || 0) - (consumption.get(id) || 0);
      if (net !== 0) return false;
    }
    return true;
  },

  getExpenseShares: () => {
    const state = get();
    const { expense, participants, guests } = state;
    if (!expense) return [];

    const consumption = getCachedConsumption(state);
    if (!consumption) return [];
    const allPersonIds = [
      ...participants.map((participant) => participant.id),
      ...guests.map((guest) => guest.id),
    ];

    return allPersonIds.map((id) => ({
      id: generateId(),
      expenseId: expense.id,
      userId: id,
      shareAmountCents: consumption.get(id) || 0,
    }));
  },

  getParticipantTotal: (userId) => {
    const state = get();
    const consumption = getCachedConsumption(state);
    if (!consumption) return 0;
    return consumption.get(userId) || 0;
  },

  hydrateFromVoice: (result, groupId) => {
    if (get().pendingCreate?.sent) return;
    get().reset();
    const currentUser = get().currentUser;
    if (!currentUser) return;

    const now = new Date().toISOString();
    const expense: Expense = {
      id: generateId(),
      groupId: groupId || "",
      creatorId: currentUser.id,
      expenseType: result.expenseType,
      title: result.title || "Despesa por voz",
      merchantName: result.merchantName ?? undefined,
      totalAmount: result.amountCents,
      // #477: voice/chat provider results carry no fee data (the source
      // schema has no fee field) - defaulting to 10% here would silently
      // persist an unconfirmed fee the user never saw or set. The manual
      // 10% default belongs only to the visibly-configured itemized form
      // (createExpense/setExpenseType), never to source hydration.
      serviceFeePercent: 0,
      serviceFeeBasisPoints: 0,
      fixedFees: 0,
      createdAt: now,
      updatedAt: now,
    };

    const items: ExpenseItem[] = result.items.map((item) => ({
      id: generateId(),
      expenseId: expense.id,
      description: item.description,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalCents,
      createdAt: now,
    }));

    set({
      expense,
      totalAmountInput: result.expenseType === "single_amount" ? result.amountCents : 0,
      participants: [currentUser],
      guests: [],
      items,
      payers: [],
      splits: [],
      billSplits: [],
      receiptAccessKey: null,
    });
  },

  createExpenseFromDm: (groupId, counterparty) => {
    if (get().pendingCreate?.sent) return;
    const currentUser = get().currentUser;
    if (!currentUser) return;

    const now = new Date().toISOString();
    const expense: Expense = {
      id: generateId(),
      groupId,
      creatorId: currentUser.id,
      expenseType: "single_amount",
      title: "",
      totalAmount: 0,
      serviceFeePercent: 0,
      serviceFeeBasisPoints: 0,
      fixedFees: 0,
      createdAt: now,
      updatedAt: now,
    };
    set({
      expense,
      totalAmountInput: 0,
      participants: [currentUser, counterparty],
      guests: [],
      items: [],
      payers: [],
      splits: [],
      billSplits: [],
      occurredOn: null,
      draftKey: crypto.randomUUID(),
      receiptAccessKey: null,
      ...DEFAULT_GROUP_CHOICE,
    });
  },

  hydrateFromChatDraft: (result, groupId, counterparty) => {
    if (get().pendingCreate?.sent) return;
    const currentUser = get().currentUser;
    if (!currentUser) return;

    const now = new Date().toISOString();
    const expense: Expense = {
      id: generateId(),
      groupId,
      creatorId: currentUser.id,
      expenseType: result.expenseType,
      title: result.title || "",
      merchantName: result.merchantName ?? undefined,
      totalAmount: result.amountCents,
      // #477: same rule as hydrateFromVoice - chat provider results carry
      // no fee data, so hydration must never silently apply one.
      serviceFeePercent: 0,
      serviceFeeBasisPoints: 0,
      fixedFees: 0,
      createdAt: now,
      updatedAt: now,
    };

    const items: ExpenseItem[] = result.items.map((item) => ({
      id: generateId(),
      expenseId: expense.id,
      description: item.description,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalCents,
      createdAt: now,
    }));

    const payers: ExpensePayer[] = [];
    if (result.payerHandle) {
      const payerId =
        result.payerHandle === "SELF"
          ? currentUser.id
          : counterparty.handle === result.payerHandle
            ? counterparty.id
            : null;
      if (payerId) {
        payers.push({
          expenseId: expense.id,
          userId: payerId,
          amountCents: result.amountCents,
        });
      }
    }
    set({
      expense,
      totalAmountInput: result.expenseType === "single_amount" ? result.amountCents : 0,
      participants: [currentUser, counterparty],
      guests: [],
      items,
      payers,
      splits: [],
      billSplits: [],
      occurredOn: null,
      draftKey: crypto.randomUUID(),
      receiptAccessKey: null,
      ...DEFAULT_GROUP_CHOICE,
    });
  },

  hydrateFromDetail: (detail, members) => {
    if (get().pendingCreate?.sent) return;
    set({
      ...detailToWizardState(detail, members),
      receiptAccessKey: null,
      ...DEFAULT_GROUP_CHOICE,
    });
  },

  reset: () => {
    set({
      expense: null,
      totalAmountInput: 0,
      participants: [],
      guests: [],
      items: [],
      payers: [],
      splits: [],
      billSplits: [],
      occurredOn: null,
      draftKey: crypto.randomUUID(),
      receiptAccessKey: null,
      ...DEFAULT_GROUP_CHOICE,
      pendingCreate: null,
    });
  },

  setPendingCreate: (pending) => set({ pendingCreate: pending }),
  clearPendingCreate: () => set({ pendingCreate: null }),
  rotateDraftKey: () => set({ draftKey: crypto.randomUUID() }),
    }),
    {
      name: `dividimos-draft:${STORAGE_NAMESPACE}`,
      storage: createJSONStorage(() => localStorage),
      version: 5,
      migrate: (persistedState, version) => {
        const state = persistedState as Partial<ExpenseState>;
        return {
          ...state,
          receiptAccessKey: state.receiptAccessKey ?? null,
          pendingCreate: version === 4 ? state.pendingCreate ?? null : null,
          ...DEFAULT_GROUP_CHOICE,
        };
      },
      merge: (persistedState, currentState) => {
        const merged = { ...currentState, ...(persistedState as Partial<ExpenseState>) };
        return { ...merged, draftKey: merged.pendingCreate?.clientId ?? merged.draftKey };
      },
      partialize: (state) => ({
        expense: state.expense,
        totalAmountInput: state.totalAmountInput,
        participants: state.participants,
        guests: state.guests,
        items: state.items,
        payers: state.payers,
        splits: state.splits,
        billSplits: state.billSplits,
        occurredOn: state.occurredOn,
        receiptAccessKey: state.receiptAccessKey,
        groupPick: state.groupPick,
        createGroupEnabled: state.createGroupEnabled,
        createGroupName: state.createGroupName,
        pendingCreate: state.pendingCreate,
      }),
    },
  ),
);
