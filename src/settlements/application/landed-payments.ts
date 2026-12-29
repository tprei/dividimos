import type { PublishedGroupRead } from "@/groups/application/group-read-connections";
import { attemptScope, ENDING_CODES, forgetAttemptId } from "@/ledger/infrastructure/attempt-storage";
import { createUnansweredWrites } from "@/shared/backend/unanswered-writes";
import { useAppStore } from "@/store/app-store";

type PaymentPair = { groupId: string; fromId: string; toUserId: string; billId?: string };

export type MemberPayment = PaymentPair & { operationId: string };

export type LandedPayment = MemberPayment & { amountCents: number };

type SentPayment = PaymentPair & { id: string; authorId: string | undefined; counted: boolean };

const payments = createUnansweredWrites<SentPayment>(ENDING_CODES);
const landedListeners = new Set<(payment: LandedPayment) => void>();

export function onMemberPaymentLanded(listener: (payment: LandedPayment) => void): () => void {
  landedListeners.add(listener);
  return () => {
    landedListeners.delete(listener);
  };
}

/**
 * The payment between these two that may have been stored without an answer. Trying again from any screen has to
 * resend it, or both could be stored. One still being sent, or that a read showed meanwhile, is not it: the balance on
 * screen already counts that one. Nor is one sent from another bill's page: each bill is its own payment.
 */
export function unansweredPaymentId({ groupId, fromId, toUserId, billId }: PaymentPair): string | null {
  const meId = useAppStore.getState().me?.id;
  const unanswered = payments.find((sent) =>
    !sent.counted && sent.authorId === meId &&
    sent.groupId === groupId && sent.fromId === fromId && sent.toUserId === toUserId &&
    (billId === undefined || sent.billId === undefined || sent.billId === billId));
  return unanswered?.id ?? null;
}

export async function sendMemberPayment<T>(payment: MemberPayment, send: () => Promise<T>): Promise<T> {
  const { operationId, ...pair } = payment;
  const authorId = useAppStore.getState().me?.id;
  const ack = await payments.send({ ...pair, id: operationId, authorId, counted: false }, send);
  // The group sheet may have started this payment and another screen finished it.
  if (authorId !== undefined) forgetAttemptId("group-payment", attemptScope(authorId, pair.groupId), operationId);
  return ack;
}

/**
 * Ends each unanswered payment the published ledger holds. The user has to hear about one that counts, or they would
 * record it again: with nobody listening it stays held. An undone or refused one ends without a word: the screen that
 * sent it still has its id, and its retry says so.
 */
export function endLandedMemberPayments({ groupId, state }: PublishedGroupRead): void {
  if (landedListeners.size === 0) return;
  const meId = useAppStore.getState().me?.id;
  for (const { write, running } of payments.all()) {
    const settlement = state.settlements.get(write.id);
    if (settlement === undefined || settlement.authorId !== meId) continue;
    if (running > 0) {
      write.counted = true;
      continue;
    }
    payments.forget(write.id);
    if (!settlement.valid || settlement.voided) continue;
    const { fromId, toUserId, amountCents } = settlement;
    for (const listener of landedListeners) listener({ operationId: write.id, groupId, fromId, toUserId, amountCents });
  }
}
