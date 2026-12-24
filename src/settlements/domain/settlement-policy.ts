type Payer = { kind: "user" | "guest"; id: string } | null;

/** Only the person who paid and the person who received can undo a payment. */
export function isSettlementParty(meId: string | null | undefined, payer: Payer, toUserId: string | null): boolean {
  if (!meId) return false;
  return toUserId === meId || (payer?.kind === "user" && payer.id === meId);
}
