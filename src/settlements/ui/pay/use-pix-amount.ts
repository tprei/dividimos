"use client";

import { selectOutstandingCents } from "@/groups/domain/debts";
import { selectPairEdgeCents } from "@/settlements/application/amount-owed";
import { pairDirection, type PaymentMode } from "@/settlements/domain/payment-pair";
import { useAppStore } from "@/store/app-store";

interface PixAmountOptions {
  mode: PaymentMode;
  counterpartyId: string;
  groupId: string;
}

/** What is open between the viewer and the other person, and what is open the other way around. */
export function usePixAmount({ mode, counterpartyId, groupId }: PixAmountOptions) {
  // The RPC cap decides whether the pair settled; the minimized edge, when it
  // still exists, is the amount the person tapped in the debt list.
  const capCents = useAppStore((state) => {
    if (!state.me) return 0;
    const { fromId, toId } = pairDirection(mode, state.me.id, counterpartyId);
    return selectOutstandingCents(state, groupId, fromId, toId);
  });
  const edgeCents = useAppStore((state) => {
    if (!state.me) return 0;
    const { fromId, toId } = pairDirection(mode, state.me.id, counterpartyId);
    return selectPairEdgeCents(state, groupId, fromId, toId);
  });
  const reverseCents = useAppStore((state) => {
    if (!state.me) return 0;
    const { fromId, toId } = pairDirection(mode, state.me.id, counterpartyId);
    return selectOutstandingCents(state, groupId, toId, fromId);
  });
  return { capCents, maxCents: edgeCents > 0 ? edgeCents : capCents, reverseCents };
}
