import type { SettlementMutationAck } from "@/settlements/application/save-payment";
import { LedgerError } from "@/shared/kernel/request-error";
import { keepsFrozenWrite } from "@/ledger/application/write-intent";
import { recordSettlement } from "@/settlements/application/save-payment";

type HeldReceipt = {
  operationId: string;
  amountCents: number;
  allowOverpay: boolean;
  /** Null when no request is in flight: the last attempt ended in an unknown outcome. */
  sending: Promise<SettlementMutationAck> | null;
};

// Module scope, not sheet state: a reopened sheet must find the receipt whose outcome is still unknown.
const held = new Map<string, HeldReceipt>();

/**
 * Records a guest payment and holds its operation id until the outcome is known.
 * The server dedups by operation id, so a retry must resend the same fields;
 * any other amount is refused until the held receipt resolves.
 */
export async function recordGuestReceipt(input: {
  groupId: string;
  guestId: string;
  creditorId: string;
  amountCents: number;
  allowOverpay: boolean;
}): Promise<SettlementMutationAck> {
  const key = `${input.groupId}:${input.guestId}:${input.creditorId}`;
  const current = held.get(key);
  if (current && (current.amountCents !== input.amountCents || current.allowOverpay !== input.allowOverpay)) {
    throw new LedgerError("guest_receipt_unresolved");
  }
  if (current?.sending) return current.sending;

  const entry: HeldReceipt = current ?? {
    operationId: crypto.randomUUID(),
    amountCents: input.amountCents,
    allowOverpay: input.allowOverpay,
    sending: null,
  };
  held.set(key, entry);
  const sending = recordSettlement({
    groupId: input.groupId,
    operationId: entry.operationId,
    from: { kind: "guest", id: input.guestId },
    toUserId: input.creditorId,
    amountCents: input.amountCents,
    allowOverpay: input.allowOverpay,
  });
  entry.sending = sending;
  sending.then(
    () => {
      held.delete(key);
    },
    (error: unknown) => {
      if (keepsFrozenWrite(error)) entry.sending = null;
      else held.delete(key);
    },
  );
  return sending;
}
