import type { ExpenseDraft } from "@/expenses/domain/expense-draft";
import { draftTotalCents } from "@/expenses/domain/expense-total";
import { isNewGuest } from "@/expenses/domain/group-guest";
import { directBillTitle, MANUAL_ITEMIZED_FEE_BASIS_POINTS } from "@/expenses/domain/start-draft";
import { formatBRL } from "@/shared/kernel/cents";

export const UNTITLED_BILL = "Conta sem título";

export function itemCountText(itemCount: number): string {
  return itemCount === 1 ? "1 item" : `${itemCount} itens`;
}

/** "3 itens, R$ 120,00", with only what the draft has. Null when there is neither. */
export function draftContents({ itemCount, totalCents }: { itemCount: number; totalCents: number }): string | null {
  const parts = [itemCount > 0 && itemCountText(itemCount), totalCents > 0 && formatBRL(totalCents)].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

export interface DraftSummary {
  /** Null when the draft never got a name. */
  title: string | null;
  itemCount: number;
  totalCents: number;
}

export function draftSummary(draft: Pick<ExpenseDraft, "expense" | "items" | "totalAmountInput">): DraftSummary {
  return {
    title: draft.expense?.title || null,
    itemCount: draft.items.length,
    totalCents: draftTotalCents(draft),
  };
}

export type DraftInspectionState = Pick<
  ExpenseDraft,
  | "expense"
  | "totalAmountInput"
  | "participants"
  | "guests"
  | "items"
  | "payers"
  | "splits"
  | "billSplits"
  | "occurredOn"
  | "receiptAccessKey"
  | "groupPick"
>;

/**
 * Determines if an in-progress draft has meaningful user-entered content
 * that warrants a confirmation dialog before replacement.
 *
 * A bill opened from a conversation starts with its group, the other person and a name, and one
 * opened from a group with its guests, so those alone say nothing. Neither does a date on its own.
 */
export function hasMeaningfulDraft(
  state: DraftInspectionState,
  currentUserId: string,
): boolean {
  if (!state.expense) {
    return false;
  }

  if (state.receiptAccessKey !== null) {
    return true;
  }

  if (state.groupPick !== null) {
    return true;
  }

  if (
    state.guests.some(isNewGuest) ||
    state.items.length > 0 ||
    state.payers.length > 0 ||
    state.splits.length > 0 ||
    state.billSplits.length > 0
  ) {
    return true;
  }

  if (state.totalAmountInput !== 0) {
    return true;
  }

  const { expense } = state;
  const others = state.participants.filter((person) => person.id !== currentUserId);
  if (!expense.groupId && (others.length > 0 || state.participants.length === 0)) {
    return true;
  }

  if (expense.fixedFees !== 0 || expense.discountCents !== 0 || expense.merchantName) {
    return true;
  }

  const cameNamed = expense.groupId !== "" && others.some((person) => expense.title === directBillTitle(person));
  if (expense.title !== "" && !cameNamed) {
    return true;
  }

  const startingFee = expense.expenseType === "itemized" ? MANUAL_ITEMIZED_FEE_BASIS_POINTS : 0;
  return expense.serviceFeeBasisPoints !== startingFee;
}
