import type { PublishedGroupRead } from "@/groups/application/group-read-connections";
import { attemptScope, endsAttempt, forgetAttemptId } from "@/ledger/infrastructure/attempt-storage";
import { currentSession, onSessionChange } from "@/shared/backend/session";
import { isUnknownOutcome } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

type PaymentPair = { groupId: string; fromId: string; toUserId: string };

export type MemberPayment = PaymentPair & { operationId: string };

export type LandedPayment = MemberPayment & { amountCents: number };

type Send = PaymentPair & { authorId: string | undefined; running: number; unanswered: boolean; counted: boolean };

const sends = new Map<string, Send>();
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

/**
 * The payment between these two that may have been stored without an answer. Trying again from any screen has to
 * resend it, or both could be stored. One still being sent, or that a read showed meanwhile, is not it: the balance on
 * screen already counts that one.
 */
export function unansweredPaymentId({ groupId, fromId, toUserId }: PaymentPair): string | null {
  const meId = useAppStore.getState().me?.id;
  for (const [operationId, sent] of sends) {
    if (sent.running > 0 || sent.counted || !sent.unanswered || sent.authorId !== meId) continue;
    if (sent.groupId === groupId && sent.fromId === fromId && sent.toUserId === toUserId) return operationId;
  }
  return null;
}

export async function sendMemberPayment<T>(payment: MemberPayment, send: () => Promise<T>): Promise<T> {
  const session = currentSession();
  const { operationId, ...pair } = payment;
  const sent = sends.get(operationId)
    ?? { ...pair, authorId: useAppStore.getState().me?.id, running: 0, unanswered: false, counted: false };
  sends.set(operationId, sent);
  sent.running += 1;
  try {
    const ack = await send();
    sends.delete(operationId);
    // The group sheet may have started this payment and another screen finished it.
    if (sent.authorId !== undefined) forgetAttemptId("group-payment", attemptScope(sent.authorId, sent.groupId), operationId);
    return ack;
  } catch (error) {
    if (!session.isCurrent()) throw error;
    sent.running -= 1;
    if (isUnknownOutcome(error)) sent.unanswered = true;
    else if (endsAttempt(error)) sent.unanswered = false;
    if (sent.running === 0 && !sent.unanswered) sends.delete(operationId);
    throw error;
  }
}

/**
 * Ends each unanswered payment the published ledger holds. The user has to hear about one that counts, or they would
 * record it again: with nobody listening it stays held. An undone or refused one ends without a word: the screen that
 * sent it still has its id, and its retry says so.
 */
export function endLandedMemberPayments({ groupId, state }: PublishedGroupRead): void {
  if (landedListeners.size === 0) return;
  const meId = useAppStore.getState().me?.id;
  for (const [operationId, sent] of sends) {
    const settlement = state.settlements.get(operationId);
    if (settlement === undefined || settlement.authorId !== meId) continue;
    if (sent.running > 0) {
      sent.counted = true;
      continue;
    }
    if (!sent.unanswered) continue;
    sends.delete(operationId);
    if (!settlement.valid || settlement.voided) continue;
    const { fromId, toUserId, amountCents } = settlement;
    for (const listener of landedListeners) listener({ operationId, groupId, fromId, toUserId, amountCents });
  }
}
