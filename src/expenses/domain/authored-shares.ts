import { centsText, FULL_PERCENT_BASIS_POINTS, percentText } from "@/expenses/domain/item-division";
import type { DivisionMethod } from "@/ledger/domain/expense-record";
import { allocateEvenly } from "@/shared/kernel/allocation";
import { parseAllocationPercentText, parseExpenseCentsText } from "@/shared/kernel/decimal-text";

/** The two ways of dividing where each person's part is typed. */
export type AuthoredMethod = Exclude<DivisionMethod, "equal">;
export type ShareTexts = Record<string, string>;

/** A typed part is worth basis points or cents, depending on the method. */
export function shareText(method: AuthoredMethod, amount: number): string {
  return method === "percentage" ? percentText(amount) : centsText(amount);
}

export function parseShareText(method: AuthoredMethod, text: string): number | null {
  const parsed =
    method === "percentage"
      ? parseAllocationPercentText(text)
      : parseExpenseCentsText(text, { format: "plain_decimal", zeroPolicy: "allow" });
  return parsed.ok ? parsed.value : null;
}

/** Everyone gets a text: an even part for the included people and zero for the rest. */
export function evenShareTexts(
  method: AuthoredMethod,
  allIds: readonly string[],
  includedIds: readonly string[],
  totalCents: number,
): ShareTexts {
  const texts = Object.fromEntries(allIds.map((id) => [id, shareText(method, 0)]));
  // Percentages start as whole numbers.
  const unit = method === "percentage" ? 100 : 1;
  const parts = allocateEvenly(method === "percentage" ? FULL_PERCENT_BASIS_POINTS / unit : totalCents, includedIds.length);
  if (parts.ok) includedIds.forEach((id, index) => { texts[id] = shareText(method, parts.value[index] * unit); });
  return texts;
}
