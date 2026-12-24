import type { ParticipantKind } from "@/ledger/domain/balances";
import type { ExpenseFoldEntry } from "./fold";
import type { MoneyV1 } from "./facts";

export function foldKey(kind: ParticipantKind, participantId: string): string {
  return `${kind}:${participantId}`;
}

export function bumpNet(nets: Map<string, number>, key: string, delta: number): void {
  const updated = (nets.get(key) ?? 0) + delta;
  if (updated === 0) nets.delete(key);
  else nets.set(key, updated);
}

export function replaceContribution(
  nets: Map<string, number>,
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
): void {
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const delta = (after.get(key) ?? 0) - (before.get(key) ?? 0);
    if (delta !== 0) bumpNet(nets, key, delta);
  }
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
