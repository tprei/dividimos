import type { PublishedGroupRead } from "@/groups/application/group-read-connections";
import { currentSession, onSessionChange } from "@/shared/backend/session";
import { isUnknownOutcome } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

export type LandedPayment = {
  operationId: string;
  groupId: string;
  fromId: string;
  toUserId: string;
  amountCents: number;
};

const sends = new Map<string, { running: number; unanswered: boolean }>();
const landedListeners = new Set<(payment: LandedPayment) => void>();

// Leaving the app's screens or switching accounts ends the session. A request it cut off may still have been stored.
onSessionChange(() => {
  for (const sent of sends.values()) {
    sent.running = 0;
    sent.unanswered = true;
  }
});

export function onMemberPaymentLanded(listener: (payment: LandedPayment) => void): () => void {
  landedListeners.add(listener);
  return () => {
    landedListeners.delete(listener);
  };
}

export async function sendMemberPayment<T>(operationId: string, send: () => Promise<T>): Promise<T> {
  const session = currentSession();
  const sent = sends.get(operationId) ?? { running: 0, unanswered: false };
  sends.set(operationId, sent);
  sent.running += 1;
  try {
    const ack = await send();
    sends.delete(operationId);
    return ack;
  } catch (error) {
    if (!session.isCurrent()) throw error;
    sent.running -= 1;
    if (isUnknownOutcome(error)) sent.unanswered = true;
    if (sent.running === 0 && !sent.unanswered) sends.delete(operationId);
    throw error;
  }
}

/**
 * Ends each unanswered payment the published ledger counts. The user has to hear about it, or they would record the
 * same payment again: with nobody listening it stays held. An undone or refused one is left to the retry that says so.
 */
export function endLandedMemberPayments({ groupId, state }: PublishedGroupRead): void {
  if (landedListeners.size === 0) return;
  const meId = useAppStore.getState().me?.id;
  for (const [operationId, { running, unanswered }] of sends) {
    if (running > 0 || !unanswered) continue;
    const settlement = state.settlements.get(operationId);
    if (settlement === undefined || !settlement.valid || settlement.voided || settlement.authorId !== meId) continue;
    sends.delete(operationId);
    const { fromId, toUserId, amountCents } = settlement;
    for (const listener of landedListeners) listener({ operationId, groupId, fromId, toUserId, amountCents });
  }
}
