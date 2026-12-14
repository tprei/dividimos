import type { GroupPaymentResult } from "@/components/chat/group-register-payment-sheet";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import {
  createFrozenStore,
  frozenAttemptScope,
  sendFrozenAttempt,
  type FrozenAttempt,
  type FrozenEntry,
  type FrozenLanding,
} from "@/lib/sync/frozen-attempts";
import { recordSettlement } from "@/lib/sync/mutations";

export type GroupPaymentSend = {
  groupId: string;
  payerId: string;
  payeeId: string;
  amountCents: number;
  allowOverpay: boolean;
};

export type GroupPaymentEntry = FrozenEntry<GroupPaymentSend, GroupPaymentResult>;

function settlementLanding(ledger: GroupLedgerState, clientId: string): FrozenLanding {
  const settlement = ledger.settlements.get(clientId);
  if (settlement === undefined) return "absent";
  return settlement.valid ? "valid" : "rejected";
}

export const groupPaymentAttempts = createFrozenStore<GroupPaymentSend, GroupPaymentResult>(
  "group-payment",
  settlementLanding,
);

function paymentSend(groupId: string, meId: string, result: GroupPaymentResult): GroupPaymentSend {
  return {
    groupId,
    payerId: result.payerIsSelf ? meId : result.counterpartyId,
    payeeId: result.payerIsSelf ? result.counterpartyId : meId,
    amountCents: result.amountCents,
    allowOverpay: result.allowOverpay,
  };
}

function samePaymentSend(left: GroupPaymentSend, right: GroupPaymentSend): boolean {
  return (
    left.groupId === right.groupId &&
    left.payerId === right.payerId &&
    left.payeeId === right.payeeId &&
    left.amountCents === right.amountCents &&
    left.allowOverpay === right.allowOverpay
  );
}

export async function confirmGroupPayment({
  meId,
  groupId,
  result,
}: {
  meId: string;
  groupId: string;
  result: GroupPaymentResult;
}): Promise<void> {
  const scope = frozenAttemptScope(meId, groupId);
  const current = groupPaymentAttempts.getState().entries[scope];
  if (current?.state === "sending") return;
  const sent = paymentSend(groupId, meId, result);
  const attempt: FrozenAttempt<GroupPaymentSend> =
    current?.state === "unknown" && samePaymentSend(current.attempt.sent, sent)
      ? current.attempt
      : { clientId: crypto.randomUUID(), sent };
  await sendFrozenAttempt({
    store: groupPaymentAttempts,
    scope,
    attempt,
    view: result,
    send: (frozen) =>
      recordSettlement({
        operationId: frozen.clientId,
        groupId: frozen.sent.groupId,
        from: { kind: "user", id: frozen.sent.payerId },
        toUserId: frozen.sent.payeeId,
        amountCents: frozen.sent.amountCents,
        allowOverpay: frozen.sent.allowOverpay,
      }),
  });
}
