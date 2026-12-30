import { createWriteSlot, newVoidIntent, type VoidIntent, type WriteSlot } from "@/ledger/application/write-intent";
import { receiveFromGuest } from "@/settlements/application/receive-from-guest";
import { voidSettlement } from "@/settlements/application/save-payment";
import type { GuestRefund } from "@/settlements/domain/guest-refund";

export interface GuestCorrections {
  /**
   * For each guest, undoes the payments and records again what stays of them. It stops at the first failure,
   * and the next call goes on from there, so no payment is undone or recorded twice.
   */
  run: (input: { groupId: string; receiverId: string; refunds: readonly GuestRefund[] }) => Promise<void>;
  /** What was undone and still has to be recorded again, after a failure in between. */
  missingCents: () => number;
}

export function createGuestCorrections(): GuestCorrections {
  const undos = new Map<string, WriteSlot<VoidIntent>>();
  const undone = new Set<string>();
  const missing = new Map<string, number>();

  const undo = async (groupId: string, paymentId: string) => {
    const slot = undos.get(paymentId) ?? createWriteSlot<VoidIntent>();
    undos.set(paymentId, slot);
    await slot.run(
      `settlement:${paymentId}`,
      () => newVoidIntent({ groupId, settlementId: paymentId }),
      voidSettlement,
    );
    undone.add(paymentId);
  };

  const recordMissing = async (groupId: string, receiverId: string) => {
    for (const [guestId, amountCents] of missing) {
      await receiveFromGuest({ groupId, guestId, creditorId: receiverId, amountCents, allowOverpay: true });
      missing.delete(guestId);
    }
  };

  return {
    missingCents: () => [...missing.values()].reduce((sum, cents) => sum + cents, 0),
    async run({ groupId, receiverId, refunds }) {
      await recordMissing(groupId, receiverId);
      for (const { guestId, correction } of refunds) {
        const left = correction?.paymentIds.filter((id) => !undone.has(id)) ?? [];
        if (correction === null || left.length === 0) continue;
        for (const paymentId of left) await undo(groupId, paymentId);
        if (correction.keptCents > 0) missing.set(guestId, correction.keptCents);
        await recordMissing(groupId, receiverId);
      }
    },
  };
}
