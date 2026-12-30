import type { DebtRow } from "@/groups/domain/debts";
import { displayNames } from "@/people/domain/display-name";

export interface HomeBalanceSummary {
  owes: DebtRow[];
  owed: DebtRow[];
  owesTotal: number;
  owedTotal: number;
  net: number;
}

export function summarizeHomeBalance(rows: readonly DebtRow[]): HomeBalanceSummary {
  const owes = rows.filter((row) => row.direction === "owes");
  const owed = rows.filter((row) => row.direction === "owed");
  const owesTotal = owes.reduce((sum, row) => sum + row.amountCents, 0);
  const owedTotal = owed.reduce((sum, row) => sum + row.amountCents, 0);
  return { owes, owed, owesTotal, owedTotal, net: owedTotal - owesTotal };
}

export function counterpartyDisplayNames(rows: readonly DebtRow[]): Map<string, string> {
  return displayNames(
    rows.map((row) => ({
      id: row.counterpartyId,
      name: row.counterpartyName,
      handle: row.counterpartyHandle,
    })),
    { style: "full" },
  );
}
