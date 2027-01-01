import type { PublishedGroupRead } from "@/groups/application/group-read-connections";
import { recordSettlement, type SettlementMutationAck } from "@/settlements/application/save-payment";
import { createUnansweredWrites } from "@/shared/backend/unanswered-writes";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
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
  /** A retry was refused, so a different receipt may be recorded, although the first request can still arrive. */
  refused: boolean;
  /** The ledger holds it undone or rejected, so its id is used up. */
  stored: boolean;
};

// Module scope, not sheet state: a reopened sheet must find the receipt whose outcome is still unknown.
const receipts = createUnansweredWrites<HeldReceipt>(new Set(["fact_rejected", "settlement_voided", "guest_claimed"]));
/** Refusals that say what the debt is now, which can change before a first request that is late arrives. */
const REFUSED_FOR_NOW: ReadonlySet<RequestErrorCode> = new Set([
  "amount_exceeds_debt",
  "guest_not_receivable",
  "refund_changed",
]);
const landedListeners = new Set<(receipt: LandedReceipt) => void>();

export function onReceiptLanded(listener: (receipt: LandedReceipt) => void): () => void {
  landedListeners.add(listener);
  return () => {
    landedListeners.delete(listener);
  };
}

function couldStillCount(state: GroupLedgerState, receipt: HeldReceipt): boolean {
  if (state.settlements.has(receipt.id)) return false;
  if (receipt.allowOverpay) return true;
  const parties = { fromKind: "guest", fromId: receipt.guestId, toUserId: receipt.creditorId } as const;
  return debtCovers(state, parties, receipt.amountCents);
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
    receipt.stored = settlement !== undefined;
    receipt.ruledOut = !counts && !couldStillCount(state, receipt);
    if (!counts || landedListeners.size === 0) continue;
    receipts.forget(receipt.id);
    const { guestId, creditorId } = receipt;
    // A different receipt may have been sent under this id since, so the amount is the ledger's.
    for (const listener of landedListeners)
      listener({ groupId, guestId, creditorId, amountCents: settlement.amountCents });
  }
}

function sendReceipt(receipt: HeldReceipt): Promise<SettlementMutationAck> {
  receipt.ruledOut = false;
  receipt.sending = receipts
    .send(receipt, () =>
      recordSettlement({
        groupId: receipt.groupId,
        operationId: receipt.id,
        from: { kind: "guest", id: receipt.guestId },
        toUserId: receipt.creditorId,
        amountCents: receipt.amountCents,
        allowOverpay: receipt.allowOverpay,
      }),
    )
    .catch((error: unknown) => {
      if (error instanceof RequestError && REFUSED_FOR_NOW.has(error.code)) receipt.refused = true;
      throw error;
    });
  return receipt.sending;
}

/**
 * Records a guest payment and holds its operation id until the outcome is known.
 * The server dedups by operation id, so a retry must resend the same fields;
 * any other amount is refused until the held receipt resolves, is ruled out or is refused.
 * One that takes its place keeps its id, so a first request that arrives late is never stored next to it.
 */
export async function receiveFromGuest(input: {
  groupId: string;
  guestId: string;
  creditorId: string;
  amountCents: number;
  allowOverpay: boolean;
}): Promise<SettlementMutationAck> {
  const last = receipts
    .all()
    .find(
      ({ write }) =>
        write.groupId === input.groupId && write.guestId === input.guestId && write.creditorId === input.creditorId,
    );
  if (last !== undefined) {
    const { write: held, running } = last;
    const { amountCents, allowOverpay } = input;
    const sameAmount = held.amountCents === amountCents;
    const replaced = (held.ruledOut || held.refused) && !(sameAmount && held.allowOverpay === allowOverpay);
    if (!replaced && !sameAmount) throw new RequestError("guest_receipt_unresolved");
    if (running > 0 && held.sending !== null) return held.sending;
    if (!replaced) return sendReceipt(held);
    if (!held.stored) return sendReceipt(Object.assign(held, { amountCents, allowOverpay, refused: false }));
    receipts.forget(held.id);
  }
  return sendReceipt({
    ...input,
    id: crypto.randomUUID(),
    sending: null,
    ruledOut: false,
    refused: false,
    stored: false,
  });
}
