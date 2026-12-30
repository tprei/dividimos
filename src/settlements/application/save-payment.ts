import { useAppStore } from "@/store/app-store";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { readGroup } from "@/groups/application/read-group";
import type { SettlementAppendAck } from "@/ledger/infrastructure/append-wire";
import { loadSettlement } from "./load-payment";
import { appendSettlement, appendSettlementVoid } from "./append-payment";
import { sendMemberPayment } from "./landed-payments";
import type { VoidIntent } from "@/ledger/application/write-intent";
import { notify, type PushPreviewScope } from "@/notifications/application/announce-event";
import { rollbackAndReconcile } from "@/shared/backend/rollback";
import { currentSession } from "@/shared/backend/session";

export type SettlementMutationAck = MutationAck & { settlementId: string };

async function refreshCachedSettlement(groupId: string, settlementId: string): Promise<void> {
  if (useAppStore.getState().settlementDetails[settlementId]?.groupId === groupId) {
    await loadSettlement(settlementId, groupId);
  }
}

async function confirmedSettlementWrite(input: {
  groupId: string;
  kind: PushPreviewScope["kind"];
  voidedSettlementId?: string;
  write: () => Promise<SettlementAppendAck>;
}): Promise<SettlementMutationAck> {
  const { groupId, kind, voidedSettlementId } = input;
  const session = currentSession();
  let ack: SettlementAppendAck;
  try {
    ack = await input.write();
  } catch (error) {
    const reconcile =
      voidedSettlementId === undefined
        ? readGroup
        : async (id: string) => {
            await Promise.all([readGroup(id), refreshCachedSettlement(id, voidedSettlementId)]);
          };
    rollbackAndReconcile([], groupId, error, reconcile, session);
  }
  const { settlementId, ledgerVersion, eventId } = ack;
  if (session.isCurrent()) {
    readGroup(groupId).catch(() => undefined);
    refreshCachedSettlement(groupId, settlementId).catch(() => undefined);
    if (eventId !== null) notify(eventId, { groupId, kind });
  }
  return { groupId, ledgerVersion, eventId, settlementId };
}

/** The operation id doubles as the settlement id, so a retry of the same payment can only ever store one. */
export function recordSettlement(input: {
  groupId: string;
  operationId: string;
  from: { kind: "user" | "guest"; id: string };
  toUserId: string;
  amountCents: number;
  allowOverpay?: boolean;
  billId?: string;
}): Promise<SettlementMutationAck> {
  const { groupId, operationId, from, toUserId, amountCents, allowOverpay = false } = input;
  const billId = from.kind === "user" ? input.billId : undefined;
  return confirmedSettlementWrite({
    groupId,
    kind: "settlement_recorded",
    write: async () => {
      const send = () =>
        appendSettlement({
          groupId,
          settlementId: operationId,
          operationId,
          fromKind: from.kind,
          fromId: from.id,
          toUserId,
          amountCents,
          allowOverpay,
          billExpenseId: billId,
        });
      const ack = await (from.kind === "user"
        ? sendMemberPayment(
            { operationId, groupId, fromId: from.id, toUserId, billId, amountCents, allowOverpay },
            send,
          )
        : send());
      useAppStore.getState().forgetCopiedPix(groupId, toUserId, billId);
      return ack;
    },
  });
}

export function voidSettlement(intent: VoidIntent): Promise<SettlementMutationAck> {
  return confirmedSettlementWrite({
    groupId: intent.groupId,
    kind: "settlement_voided",
    voidedSettlementId: intent.targetId,
    write: async () => ({ settlementId: intent.targetId, ...(await appendSettlementVoid(intent)) }),
  });
}
