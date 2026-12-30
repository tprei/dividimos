import { splitEvenly } from "@/shared/kernel/allocation";
import { draftTotalCents } from "@/expenses/domain/expense-total";
import { recomputeDivisionShares, type ItemDivisionValue } from "@/expenses/domain/item-division";
import {
  newDraftId,
  personIdsOf,
  type DraftChange,
  type DraftItem,
  type DraftItemSplit,
  type ExpenseDraft,
} from "@/expenses/domain/expense-draft";

/** What the lines above an item add up to, which decides who takes its leftover cents. */
export function centsAbove(items: readonly Pick<DraftItem, "id" | "totalPriceCents">[], itemId: string): number {
  const above = items.slice(
    0,
    items.findIndex((item) => item.id === itemId),
  );
  return above.reduce((sum, item) => sum + item.totalPriceCents, 0);
}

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

export function addItem(draft: ExpenseDraft, item: Omit<DraftItem, "id" | "expenseId" | "createdAt">): DraftChange {
  const createdAt = new Date().toISOString();
  const items = [...draft.items, { ...item, id: newDraftId(), expenseId: draft.expense?.id || "", createdAt }];
  return withoutStalePayers(draft, { items });
}

export function updateItem(draft: ExpenseDraft, itemId: string, updates: Partial<DraftItem>): DraftChange {
  const existing = draft.items.find((item) => item.id === itemId);
  if (!existing) return {};
  const updated = { ...existing, ...updates };
  const items = draft.items.map((item) => (item.id === itemId ? updated : item));
  return withoutStalePayers(draft, {
    items,
    splits:
      existing.totalPriceCents === updated.totalPriceCents
        ? draft.splits
        : splitsForNewPrice(draft.splits, updated, centsAbove(items, itemId)),
  });
}

/** Equal and percent divisions follow the new price. Fixed cents stay as typed. */
function splitsForNewPrice(
  splits: DraftItemSplit[],
  { id: itemId, totalPriceCents }: Pick<DraftItem, "id" | "totalPriceCents">,
  centsBefore: number,
): DraftItemSplit[] {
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
    centsBefore,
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
    splits: draft.splits.filter((split) => split.itemId !== itemId),
  });
}

export function equalItemSplits(
  item: Pick<DraftItem, "id" | "totalPriceCents">,
  personIds: readonly string[],
  centsBefore: number,
): DraftItemSplit[] {
  const cents = splitEvenly(item.totalPriceCents, personIds.length, centsBefore);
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
      ...items.flatMap((item) => equalItemSplits(item, personIds, centsAbove(draft.items, item.id))),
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
