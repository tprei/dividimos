import type { PublishedGroupRead } from "@/groups/application/group-read-connections";
import { recordSettlement, type SettlementMutationAck } from "@/settlements/application/save-payment";
import { createUnansweredWrites } from "@/shared/backend/unanswered-writes";
import { RequestError } from "@/shared/kernel/request-error";
import { debtCovers } from "@/ledger/domain/fact-rules";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import { useAppStore } from "@/store/app-store";

export type LandedReceipt = { groupId: string; guestId: string; creditorId: string; amountCents: number };

type HeldReceipt = LandedReceipt & {
  id: string;
  allowOverpay: boolean;
  sending: Promise<SettlementMutationAck> | null;
  /** The last ledger read does not count it and would not if it arrived now, so a different receipt may be recorded. */
  ruledOut: boolean;
};

// Module scope, not sheet state: a reopened sheet must find the receipt whose outcome is still unknown.
const receipts = createUnansweredWrites<HeldReceipt>(
  new Set(["fact_rejected", "settlement_voided", "amount_exceeds_debt", "guest_claimed", "guest_not_receivable"]),
);
const landedListeners = new Set<(receipt: LandedReceipt) => void>();

export function onReceiptLanded(listener: (receipt: LandedReceipt) => void): () => void {
  landedListeners.add(listener);
  return () => {
    landedListeners.delete(listener);
  };
}

function couldStillCount(state: GroupLedgerState, receipt: HeldReceipt): boolean {
  if (state.settlements.has(receipt.id)) return false;
  const { guestId, creditorId, amountCents, allowOverpay } = receipt;
  return allowOverpay || debtCovers(state, { fromKind: "guest", fromId: guestId, toUserId: creditorId }, amountCents);
}

/**
 * Ends each unanswered receipt the published ledger counts, so the guest's next payment is a new one.
 * The user has to hear about it, or they would record the same payment again: with nobody listening it stays held.
 * A receipt still being sent is left to its own answer. An undone or refused one, or one the debt no longer covers,
 * is kept for the retry of that same receipt, which says so, and stops holding back a different one.
 */
export function endLandedReceipts({ groupId, state }: PublishedGroupRead): void {
  const viewerId = useAppStore.getState().me?.id;
  for (const { write: receipt, running } of receipts.all()) {
    if (running > 0 || receipt.groupId !== groupId || receipt.creditorId !== viewerId) continue;
    const settlement = state.settlements.get(receipt.id);
    const counts = settlement !== undefined && settlement.valid && !settlement.voided;
    receipt.ruledOut = !counts && !couldStillCount(state, receipt);
    if (!counts || landedListeners.size === 0) continue;
    receipts.forget(receipt.id);
    for (const listener of landedListeners) listener(receipt);
  }
}

/**
 * Records a guest payment and holds its operation id until the outcome is known.
 * The server dedups by operation id, so a retry must resend the same fields;
 * any other amount is refused until the held receipt resolves or is ruled out.
 */
export async function receiveFromGuest(input: {
  groupId: string;
  guestId: string;
  creditorId: string;
  amountCents: number;
  allowOverpay: boolean;
}): Promise<SettlementMutationAck> {
  const last = receipts.all().find(({ write }) =>
    write.groupId === input.groupId && write.guestId === input.guestId && write.creditorId === input.creditorId);
  const sameAmount = last?.write.amountCents === input.amountCents;
  const replaced = last?.write.ruledOut === true && !(sameAmount && last.write.allowOverpay === input.allowOverpay);
  if (last && !replaced && !sameAmount) throw new RequestError("guest_receipt_unresolved");
  if (last && last.running > 0 && last.write.sending !== null) return last.write.sending;
  if (last && replaced) receipts.forget(last.write.id);

  const receipt: HeldReceipt = last && !replaced
    ? last.write
    : { ...input, id: crypto.randomUUID(), sending: null, ruledOut: false };
  receipt.ruledOut = false;
  receipt.sending = receipts.send(receipt, () => recordSettlement({
    groupId: receipt.groupId,
    operationId: receipt.id,
    from: { kind: "guest", id: receipt.guestId },
    toUserId: receipt.creditorId,
    amountCents: receipt.amountCents,
    allowOverpay: receipt.allowOverpay,
  }));
  return receipt.sending;
}
