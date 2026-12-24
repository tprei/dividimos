import { sharesByPerson } from "@/expenses/domain/division";
import { personIdsOf, type ExpenseDraft } from "@/expenses/domain/expense-draft";
import type { DebtEdge } from "@/ledger/domain/balances";

/** Who would owe whom if the draft were saved now. */
export function selectPreviewDebts(state: ExpenseDraft): DebtEdge[] {
  const { expense, payers } = state;
  const allPersonIds = personIdsOf(state);
  if (!expense || allPersonIds.length === 0) return [];
  const consumption = sharesByPerson(expense, allPersonIds, state.items, state.splits, state.billSplits);

  const payment = new Map<string, number>();
  for (const id of allPersonIds) {
    payment.set(id, 0);
  }

  for (const payer of payers) {
    payment.set(payer.userId, (payment.get(payer.userId) || 0) + payer.amountCents);
  }

  const debtors: { id: string; amount: number }[] = [];
  const creditors: { id: string; amount: number }[] = [];

  for (const id of allPersonIds) {
    const net = (payment.get(id) || 0) - (consumption.get(id) || 0);
    if (net < 0) debtors.push({ id, amount: Math.abs(net) });
    if (net > 0) creditors.push({ id, amount: net });
  }

  debtors.sort((a, b) => b.amount - a.amount);
  creditors.sort((a, b) => b.amount - a.amount);

  const debts: DebtEdge[] = [];
  let di = 0;
  let ci = 0;

  while (di < debtors.length && ci < creditors.length) {
    const transfer = Math.min(debtors[di].amount, creditors[ci].amount);
    if (transfer <= 0) break;

    debts.push({
      fromUserId: debtors[di].id,
      toUserId: creditors[ci].id,
      amountCents: transfer,
    });

    debtors[di].amount -= transfer;
    creditors[ci].amount -= transfer;

    if (debtors[di].amount <= 0) di++;
    if (creditors[ci].amount <= 0) ci++;
  }

  return debts;
}
