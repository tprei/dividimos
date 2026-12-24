import type { ReviewRow } from "@/expenses/domain/receipt-review";
import { findCombinableLines } from "@/expenses/domain/receipt-lines";
import type { ReceiptLineCombination } from "@/expenses/ui/receipt/receipt-item-row";

type CombinationActions = {
  /** Set once the person answered the first suggestion. Later ones are quiet. */
  answered: boolean;
  onCombine: (indexes: readonly number[]) => void;
  onKeepSeparate: (index: number) => void;
  onSeparate: (index: number) => void;
};

/** Which rows look like the same thing twice, and what each row offers to do about it. */
export function receiptCombinations(
  rows: readonly ReviewRow[],
  { answered, onCombine, onKeepSeparate, onSeparate }: CombinationActions,
): (ReceiptLineCombination | undefined)[] {
  const groups = findCombinableLines(rows.map((row) => row.item)).map(({ indexes }) => ({
    indexes,
    count: indexes.reduce((sum, member) => sum + Math.max(rows[member].members.length, 1), 0),
  }));
  const groupOf = (index: number) => groups.findIndex(({ indexes }) => indexes.includes(index));

  const actionAt = (index: number): ReceiptLineCombination["action"] => {
    const groupIndex = groupOf(index);
    if (groupIndex === -1) return undefined;
    const { count, indexes } = groups[groupIndex];
    if (index !== indexes.findLast((member) => rows[member].members.length === 0)) return undefined;
    if (answered || groupIndex > 0) return { kind: "quiet", count, onCombine: () => onCombine(indexes) };
    return {
      kind: "prompt",
      count,
      onCombine: () => onCombine(indexes),
      onKeepSeparate: () => onKeepSeparate(index),
    };
  };

  return rows.map((row, index) => {
    const groupIndex = groupOf(index);
    const grouped = groupIndex !== -1;
    const grouping = {
      linkedFromPrevious: grouped && groupOf(index - 1) === groupIndex,
      linkedToNext: grouped && groupOf(index + 1) === groupIndex,
      action: actionAt(index),
    };
    if (row.members.length > 0) {
      return {
        ...grouping,
        kind: "combined",
        originalLines: row.members.map((member) => member.item),
        onSeparate: () => onSeparate(index),
      };
    }
    return grouped ? { ...grouping, kind: "matching" } : undefined;
  });
}
