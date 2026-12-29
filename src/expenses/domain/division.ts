import { itemsTotalCents, serviceFeeCentsOf } from "@/expenses/domain/expense-total";
import type { DraftHeader, DraftItem, DraftItemSplit, DraftSplit } from "@/expenses/domain/expense-draft";
import { allocateByWeights, allocateEvenly } from "@/shared/kernel/allocation";
import { parseDiscountCents } from "@/shared/kernel/discount";

function unassignedCentsOf(items: readonly DraftItem[], splits: readonly DraftItemSplit[]): number {
  const assigned = new Map<string, number>();
  for (const { itemId, computedAmountCents } of splits) {
    assigned.set(itemId, (assigned.get(itemId) ?? 0) + computedAmountCents);
  }
  return items.reduce((sum, item) => sum + Math.max(0, item.totalPriceCents - (assigned.get(item.id) ?? 0)), 0);
}

/** Who has a part of an item. A part of zero cents is not one. */
export function peopleWithItems(splits: readonly DraftItemSplit[]): ReadonlySet<string> {
  return new Set(splits.filter((split) => split.computedAmountCents > 0).map((split) => split.userId));
}

/**
 * How many cents of the expense each person consumed. Recorded parts win.
 * Otherwise item shares count as written, the service fee and the discount
 * follow each person's items, and fixed fees split evenly among who has an
 * item. The service fee and the discount of items nobody has yet are left out
 * until someone takes them.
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
  const itemsCents = itemsTotalCents(items);
  const consumed = personIds.map((id) => shares.get(id) ?? 0);
  const weights = [...consumed, unassignedCentsOf(items, splits)];
  const serviceFeeCents = serviceFeeCentsOf(itemsCents, expense.serviceFeeBasisPoints);
  if (serviceFeeCents > 0) {
    if (consumed.every((cents) => cents === 0)) return shares;
    const fees = allocateByWeights(serviceFeeCents, weights);
    if (!fees.ok) return shares;
    personIds.forEach((id, index) => add(id, fees.value[index]));
  }
  const discount = parseDiscountCents(expense.discountCents, itemsCents);
  if (discount.ok && discount.value > 0) {
    const parts = allocateByWeights(discount.value, weights);
    if (!parts.ok) return shares;
    personIds.forEach((id, index) => add(id, -parts.value[index]));
  }
  if (expense.fixedFees > 0) {
    const eating = peopleWithItems(splits);
    const withItems = personIds.filter((id) => eating.has(id));
    const among = withItems.length > 0 ? withItems : personIds;
    const fees = allocateEvenly(expense.fixedFees, among.length);
    if (!fees.ok) return shares;
    among.forEach((id, index) => add(id, fees.value[index]));
  }
  return shares;
}
