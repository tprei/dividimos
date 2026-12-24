import { brandExpenseCents } from "@/shared/kernel/cents";
import { computeExpenseLineTotalCents, type ExpenseQuantity } from "@/shared/kernel/quantity";
import type { ReceiptItem } from "@/expenses/server/read-receipt";

export interface CombinableGroup { indexes: number[] }

function normalizeDescription(description: string): string {
  return description
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function staysExact(lines: readonly ReceiptItem[]): boolean {
  const combined = combineReceiptLines(lines);
  const exact = computeExpenseLineTotalCents(
    combined.quantity as ExpenseQuantity,
    brandExpenseCents(combined.unitPriceCents),
  );
  return exact.ok && exact.value === combined.totalCents;
}

/** Groups of two or more lines with the same unit price and normalized description. */
export function findCombinableLines(items: readonly ReceiptItem[]): CombinableGroup[] {
  const indexesByKey = new Map<string, number[]>();
  for (const [index, item] of items.entries()) {
    const description = normalizeDescription(item.description);
    if (description === "") {
      continue;
    }
    const key = JSON.stringify([item.unitPriceCents, description]);
    const indexes = indexesByKey.get(key);
    if (indexes) {
      indexes.push(index);
    } else {
      indexesByKey.set(key, [index]);
    }
  }
  return [...indexesByKey.values()]
    .filter((indexes) => indexes.length > 1 && staysExact(indexes.map((index) => items[index])))
    .map((indexes) => ({ indexes }));
}

/** One line whose quantity and total are the sums; unit price, description and icon come from the first. */
export function combineReceiptLines(items: readonly ReceiptItem[]): ReceiptItem {
  if (items.length === 0) {
    throw new RangeError("cannot combine an empty list of receipt lines");
  }
  let quantity = 0;
  let totalCents = 0;
  for (const item of items) {
    quantity += item.quantity;
    totalCents += item.totalCents;
  }
  return { ...items[0], quantity, totalCents };
}

export function replaceLinesByOrigin<T extends { readonly origin: number }>(
  lines: readonly T[],
  removedIndexes: readonly number[],
  addedLines: readonly T[],
): T[] {
  const removed = new Set(removedIndexes);
  return lines
    .filter((_, index) => !removed.has(index))
    .concat(addedLines)
    .sort((left, right) => left.origin - right.origin);
}
