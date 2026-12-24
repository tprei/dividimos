import type { ExpenseState } from "@/expenses/application/draft-store";

export type DraftInspectionState = Pick<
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
  | "receiptAccessKey"
  | "groupPick"
>;

/**
 * Determines if an in-progress draft has meaningful user-entered content
 * that warrants a confirmation dialog before replacement.
 *
 * Baselines (from selectDraftForType):
 * - single_amount: title "", serviceFeeBasisPoints 0, participants [me],
 *   no guests/items/payers/splits/billSplits, totalAmountInput 0, fixedFees 0.
 * - itemized: title "", serviceFeeBasisPoints 1000, otherwise same empties.
 *
 * Any deviation, or occurredOn !== null, receiptAccessKey !== null, or groupPick !== null -> meaningful.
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
    state.guests.length > 0 ||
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

  const hasOnlyMe =
    state.participants.length === 1 && state.participants[0]?.id === currentUserId;
  if (!hasOnlyMe) {
    return true;
  }

  const { expense } = state;
  if (expense.fixedFees !== 0) {
    return true;
  }

  if (expense.merchantName) {
    return true;
  }

  if (expense.expenseType === "single_amount") {
    if (expense.title !== "" || expense.serviceFeeBasisPoints !== 0) {
      return true;
    }
    return false;
  }

  if (expense.expenseType === "itemized") {
    if (expense.title !== "" || expense.serviceFeeBasisPoints !== 1000) {
      return true;
    }
    return false;
  }

  return true;
}
