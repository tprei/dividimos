export type PaymentMode = "pay" | "collect";

export interface CounterpartyDebt {
  id: string;
  owedByMeCents: number;
  owedToMeCents: number;
}

export function pairDirection(
  mode: PaymentMode,
  meId: string,
  counterpartyId: string,
): { fromId: string; toId: string } {
  return mode === "pay"
    ? { fromId: meId, toId: counterpartyId }
    : { fromId: counterpartyId, toId: meId };
}

/** The member you have the most open money with, in either direction. */
export function largestBalanceId(counterparties: readonly CounterpartyDebt[]): string | null {
  let best: CounterpartyDebt | null = null;
  for (const member of counterparties) {
    const open = Math.max(member.owedByMeCents, member.owedToMeCents);
    if (best === null || open > Math.max(best.owedByMeCents, best.owedToMeCents)) {
      best = member;
    }
  }
  return best?.id ?? null;
}

/**
 * When only one side of the pair owes, that side is almost certainly the
 * one paying; otherwise keep whatever direction the user already had.
 */
export function directionWithDebt(member: CounterpartyDebt | null, payerIsSelf: boolean): boolean {
  if (!member) return payerIsSelf;
  if (member.owedByMeCents > 0 && member.owedToMeCents === 0) return true;
  if (member.owedToMeCents > 0 && member.owedByMeCents === 0) return false;
  return payerIsSelf;
}
