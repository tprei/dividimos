import { splitEvenly } from "@/shared/kernel/allocation";
import { draftTotalCents, itemsTotalCents } from "@/expenses/domain/expense-total";
import { recomputeDivisionShares, type ItemDivisionValue } from "@/expenses/domain/item-division";
import {
  newDraftId,
  personIdsOf,
  type DraftChange,
  type DraftHeader,
  type DraftItem,
  type DraftItemSplit,
  type ExpenseDraft,
} from "@/expenses/domain/expense-draft";

/** Payers typed against the old total no longer add up once it moves. */
export function withoutStalePayers(draft: ExpenseDraft, change: DraftChange): DraftChange {
  const before = draftTotalCents(draft);
  return draftTotalCents({ ...draft, ...change }) === before ? change : { ...change, payers: [] };
}

export function withoutOutdatedShares(draft: ExpenseDraft, change: DraftChange): DraftChange {
  if (draft.expense?.expenseType !== "itemized" || draft.billSplits.length === 0) return change;
  const next = { ...draft, ...change };
  const redivided =
    next.splits !== draft.splits ||
    next.participants !== draft.participants ||
    next.guests !== draft.guests ||
    draftTotalCents(next) !== draftTotalCents(draft);
  return redivided ? { ...change, billSplits: [] } : change;
}

function withItemsTotal(expense: DraftHeader | null, items: readonly DraftItem[], updatedAt: string): DraftHeader | null {
  if (!expense || expense.expenseType === "single_amount") return expense;
  return { ...expense, totalAmount: itemsTotalCents(items), updatedAt };
}

export function addItem(draft: ExpenseDraft, item: Omit<DraftItem, "id" | "expenseId" | "createdAt">): DraftChange {
  const now = new Date().toISOString();
  const items = [...draft.items, { ...item, id: newDraftId(), expenseId: draft.expense?.id || "", createdAt: now }];
  return withoutStalePayers(draft, { items, expense: withItemsTotal(draft.expense, items, now) });
}

export function updateItem(draft: ExpenseDraft, itemId: string, updates: Partial<DraftItem>): DraftChange {
  const existing = draft.items.find((item) => item.id === itemId);
  if (!existing) return {};
  const updated = { ...existing, ...updates };
  const items = draft.items.map((item) => (item.id === itemId ? updated : item));
  return withoutStalePayers(draft, {
    items,
    expense: withItemsTotal(draft.expense, items, new Date().toISOString()),
    splits:
      existing.totalPriceCents === updated.totalPriceCents
        ? draft.splits
        : splitsForNewPrice(draft.splits, itemId, updated.totalPriceCents),
  });
}

/** Equal and percent divisions follow the new price. Fixed cents stay as typed. */
function splitsForNewPrice(splits: DraftItemSplit[], itemId: string, totalPriceCents: number): DraftItemSplit[] {
  const itemSplits = splits.filter((split) => split.itemId === itemId);
  const mode = itemSplits[0]?.splitType;
  if (!mode || mode === "fixed" || itemSplits.some((split) => split.splitType !== mode)) return splits;
  const recomputed = recomputeDivisionShares(
    {
      mode,
      shares: itemSplits.map((split) => ({
        participantId: split.userId,
        cents: split.computedAmountCents,
        ...(mode === "percentage" ? { basisPoints: Math.round(split.value * 100) } : {}),
      })),
    },
    totalPriceCents,
  );
  return [
    ...splits.filter((split) => split.itemId !== itemId),
    ...itemSplits.map((split, index) => {
      const share = recomputed.shares[index];
      return {
        ...split,
        value: mode === "percentage" ? (share.basisPoints ?? 0) / 100 : 100 / recomputed.shares.length,
        computedAmountCents: share.cents,
      };
    }),
  ];
}

export function removeItem(draft: ExpenseDraft, itemId: string): DraftChange {
  if (!draft.items.some((item) => item.id === itemId)) return {};
  const items = draft.items.filter((item) => item.id !== itemId);
  return withoutStalePayers(draft, {
    items,
    expense: withItemsTotal(draft.expense, items, new Date().toISOString()),
    splits: draft.splits.filter((split) => split.itemId !== itemId),
  });
}

export function equalItemSplits(item: Pick<DraftItem, "id" | "totalPriceCents">, personIds: readonly string[]): DraftItemSplit[] {
  const cents = splitEvenly(item.totalPriceCents, personIds.length);
  return personIds.map((userId, index) => ({
    id: newDraftId(),
    itemId: item.id,
    userId,
    splitType: "equal",
    value: 100 / personIds.length,
    computedAmountCents: cents[index],
  }));
}

export function assignItemsEqually(
  draft: ExpenseDraft,
  itemIds: readonly string[],
  personIds: readonly string[],
): DraftChange | null {
  const targeted = new Set(itemIds);
  const items = draft.items.filter((item) => targeted.has(item.id));
  if (items.length === 0 || personIds.length === 0) return null;
  return {
    splits: [
      ...draft.splits.filter((split) => !targeted.has(split.itemId)),
      ...items.flatMap((item) => equalItemSplits(item, personIds)),
    ],
  };
}

export function divideItem(draft: ExpenseDraft, itemId: string, division: ItemDivisionValue): DraftChange {
  if (!draft.items.some((item) => item.id === itemId) || division.shares.length === 0) return {};
  const known = new Set(personIdsOf(draft));
  if (division.shares.some((share) => !known.has(share.participantId))) return {};
  return {
    splits: [
      ...draft.splits.filter((split) => split.itemId !== itemId),
      ...division.shares.map((share) => ({
        id: newDraftId(),
        itemId,
        userId: share.participantId,
        splitType: division.mode,
        value: splitValueOf(division, share),
        computedAmountCents: share.cents,
      })),
    ],
  };
}

function splitValueOf(division: ItemDivisionValue, share: ItemDivisionValue["shares"][number]): number {
  if (division.mode === "equal") return 100 / division.shares.length;
  if (division.mode === "percentage") return (share.basisPoints ?? 0) / 100;
  return share.cents;
}
