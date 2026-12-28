import type { PublishedGroupRead } from "@/groups/application/group-read-connections";
import { recordSettlement, type SettlementMutationAck } from "@/settlements/application/save-payment";
import { onSessionChange } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { keepsFrozenWrite } from "@/ledger/application/write-intent";
import { debtCovers } from "@/ledger/domain/fact-rules";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import { useAppStore } from "@/store/app-store";

export type LandedReceipt = { groupId: string; guestId: string; creditorId: string; amountCents: number };

type HeldReceipt = {
  groupId: string;
  guestId: string;
  creditorId: string;
  operationId: string;
  amountCents: number;
  allowOverpay: boolean;
  /** Null when this session has no request in flight: the outcome of the last attempt is unknown. */
  sending: Promise<SettlementMutationAck> | null;
  /** The last ledger read does not count it and would not if it arrived now, so a different receipt may be recorded. */
  ruledOut: boolean;
};

// Module scope, not sheet state: a reopened sheet must find the receipt whose outcome is still unknown.
const held = new Map<string, HeldReceipt>();
const landedListeners = new Set<(receipt: LandedReceipt) => void>();

const REFUSED_BEFORE_LEDGER_CHECK: ReadonlySet<RequestErrorCode> = new Set([
  "unauthenticated",
  "session_revoked",
  "keys_rate_limited",
]);

function leavesEarlierAttemptUnknown(error: unknown): boolean {
  return error instanceof RequestError && REFUSED_BEFORE_LEDGER_CHECK.has(error.code);
}

// Leaving the app's screens or switching accounts ends the session. A request it cut off may still have been stored.
onSessionChange(() => {
  for (const receipt of held.values()) receipt.sending = null;
});

export function onReceiptLanded(listener: (receipt: LandedReceipt) => void): () => void {
  landedListeners.add(listener);
  return () => {
    landedListeners.delete(listener);
  };
}

function couldStillCount(state: GroupLedgerState, receipt: HeldReceipt): boolean {
  if (state.settlements.has(receipt.operationId)) return false;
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
  for (const [key, receipt] of held) {
    if (receipt.sending !== null || receipt.groupId !== groupId || receipt.creditorId !== viewerId) continue;
    const settlement = state.settlements.get(receipt.operationId);
    const counts = settlement !== undefined && settlement.valid && !settlement.voided;
    receipt.ruledOut = !counts && !couldStillCount(state, receipt);
    if (!counts || landedListeners.size === 0) continue;
    held.delete(key);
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
  const key = `${input.groupId}:${input.guestId}:${input.creditorId}`;
  const last = held.get(key);
  const sameAmount = last?.amountCents === input.amountCents;
  const replaced = last?.ruledOut === true && !(sameAmount && last.allowOverpay === input.allowOverpay);
  const current = replaced ? undefined : last;
  if (current && !sameAmount) throw new RequestError("guest_receipt_unresolved");
  if (current?.sending) return current.sending;
  const triedBefore = current !== undefined;

  const entry: HeldReceipt = current ?? {
    groupId: input.groupId,
    guestId: input.guestId,
    creditorId: input.creditorId,
    operationId: crypto.randomUUID(),
    amountCents: input.amountCents,
    allowOverpay: input.allowOverpay,
    sending: null,
    ruledOut: false,
  };
  entry.ruledOut = false;
  held.set(key, entry);
  const sending = recordSettlement({
    groupId: input.groupId,
    operationId: entry.operationId,
    from: { kind: "guest", id: input.guestId },
    toUserId: input.creditorId,
    amountCents: entry.amountCents,
    allowOverpay: entry.allowOverpay,
  });
  entry.sending = sending;
  sending.then(
    () => {
      if (entry.sending === sending) held.delete(key);
    },
    (error: unknown) => {
      if (entry.sending !== sending) return;
      if (keepsFrozenWrite(error) || (triedBefore && leavesEarlierAttemptUnknown(error))) entry.sending = null;
      else held.delete(key);
    },
  );
  return sending;
}
