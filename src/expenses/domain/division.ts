import { itemsTotalCents, serviceFeeCentsOf } from "@/expenses/domain/expense-total";
import type { DraftHeader, DraftItem, DraftItemSplit, DraftSplit } from "@/expenses/domain/expense-draft";
import { allocateByWeights, allocateEvenly } from "@/shared/kernel/allocation";

/**
 * How many cents of the expense each person consumed. Item shares count as
 * written, the service fee follows each person's items, and fixed fees split
 * evenly.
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

  if (expense.expenseType === "single_amount") {
    for (const split of billSplits) add(split.userId, split.computedAmountCents);
    return shares;
  }

  for (const split of splits) add(split.userId, split.computedAmountCents);
  const itemsCents = itemsTotalCents(items);
  if (expense.serviceFeeBasisPoints > 0 && itemsCents > 0) {
    const weights = personIds.map((id) => shares.get(id) ?? 0);
    const fees = allocateByWeights(serviceFeeCentsOf(itemsCents, expense.serviceFeeBasisPoints), weights);
    if (!fees.ok) return shares;
    personIds.forEach((id, index) => add(id, fees.value[index]));
  }
  if (expense.fixedFees > 0) {
    const fees = allocateEvenly(expense.fixedFees, personIds.length);
    if (!fees.ok) return shares;
    personIds.forEach((id, index) => add(id, fees.value[index]));
  }
  return shares;
}
