import { itemsTotalCents, serviceFeeCentsOf } from "@/expenses/domain/expense-total";
import type { DraftHeader, DraftItem, DraftItemSplit, DraftSplit } from "@/expenses/domain/expense-draft";
import { allocateByWeights, allocateEvenly } from "@/shared/kernel/allocation";

function unassignedCentsOf(items: readonly DraftItem[], splits: readonly DraftItemSplit[]): number {
  const assigned = new Map<string, number>();
  for (const { itemId, computedAmountCents } of splits) {
    assigned.set(itemId, (assigned.get(itemId) ?? 0) + computedAmountCents);
  }
  return items.reduce((sum, item) => sum + Math.max(0, item.totalPriceCents - (assigned.get(item.id) ?? 0)), 0);
}

/**
 * How many cents of the expense each person consumed. Recorded parts win.
 * Otherwise item shares count as written, the service fee follows each
 * person's items, and fixed fees split evenly among who has an item. A part
 * of zero cents is not an item. The service fee of items nobody has yet is
 * left out until someone takes them.
 */
export function sharesByPerson(
  expense: DraftHeader,
  personIds: readonly string[],
  items: readonly DraftItem[],
  splits: readonly DraftItemSplit[],
  billSplits: readonly DraftSplit[],
): Map<string, number> {
  const shares = new Map(personIds.map((id) => [id, 0]));
  const add = (id: string, cents: number) => shares.set(id, (shares.get(id) ?? 0) + cents);

  if (expense.expenseType === "single_amount" || billSplits.length > 0) {
    for (const split of billSplits) add(split.userId, split.computedAmountCents);
    return shares;
  }

  for (const split of splits) add(split.userId, split.computedAmountCents);
  const serviceFeeCents = serviceFeeCentsOf(itemsTotalCents(items), expense.serviceFeeBasisPoints);
  if (serviceFeeCents > 0) {
    const weights = personIds.map((id) => shares.get(id) ?? 0);
    if (weights.every((cents) => cents === 0)) return shares;
    const fees = allocateByWeights(serviceFeeCents, [...weights, unassignedCentsOf(items, splits)]);
    if (!fees.ok) return shares;
    personIds.forEach((id, index) => add(id, fees.value[index]));
  }
  if (expense.fixedFees > 0) {
    const eating = new Set(splits.filter((split) => split.computedAmountCents > 0).map((split) => split.userId));
    const withItems = personIds.filter((id) => eating.has(id));
    const among = withItems.length > 0 ? withItems : personIds;
    const fees = allocateEvenly(expense.fixedFees, among.length);
    if (!fees.ok) return shares;
    among.forEach((id, index) => add(id, fees.value[index]));
  }
  return shares;
}
