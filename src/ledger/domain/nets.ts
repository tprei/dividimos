import type { ParticipantKind } from "@/ledger/domain/balances";
import type { ExpenseFoldEntry } from "./fold";
import type { MoneyV1 } from "./facts";

export function foldKey(kind: ParticipantKind, participantId: string): string {
  return `${kind}:${participantId}`;
}

export function expenseRows(money: MoneyV1): Map<string, number> {
  const paid = new Array<number>(money.participants.length).fill(0);
  for (const payer of money.payers) paid[payer.participantIndex] += payer.amountCents;
  const rows = new Map<string, number>();
  money.participants.forEach((participant, index) => {
    const id = participant.kind === "user" ? participant.userId : participant.guestId;
    rows.set(foldKey(participant.kind, id), paid[index] - money.shares[index]);
  });
  return rows;
}

export function contributingRowsOf(entry: ExpenseFoldEntry): Map<string, number> {
  const current = entry.current;
  if (entry.unsupported || current === null || current.lifecycle !== "active") return new Map();
  return expenseRows(current.money);
}
