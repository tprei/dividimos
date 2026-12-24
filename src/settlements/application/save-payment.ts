import { useAppStore } from "@/store/app-store";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import { getAuthGeneration } from "@/shared/backend/session";
import { refreshLedgerProjection } from "@/groups/application/load-group";
import type { SettlementAppendAck } from "@/ledger/infrastructure/append-wire";
import { refreshSettlement } from "./load-payment";
import { appendSettlement, appendSettlementVoid } from "./append-payment";
import type { VoidIntent } from "@/ledger/application/write-intent";
import { notify, type PushPreviewScope } from "@/notifications/application/announce-event";
import { rollbackAndReconcile } from "@/shared/backend/rollback";

export type SettlementMutationAck = MutationAck & { settlementId: string };

async function refreshCachedSettlement(groupId: string, settlementId: string): Promise<void> {
  if (useAppStore.getState().settlementDetails[settlementId]?.groupId === groupId) {
    await refreshSettlement(settlementId, groupId);
  }
}

async function confirmedSettlementWrite(input: {
  groupId: string;
  kind: PushPreviewScope["kind"];
  voidedSettlementId?: string;
  write: () => Promise<SettlementAppendAck>;
}): Promise<SettlementMutationAck> {
  const { groupId, kind, voidedSettlementId } = input;
  const auth = getAuthGeneration();
  let ack: SettlementAppendAck;
  try {
    ack = await input.write();
  } catch (error) {
    const reconcile = voidedSettlementId === undefined ? refreshLedgerProjection : async (id: string) => {
      await Promise.all([refreshLedgerProjection(id), refreshCachedSettlement(id, voidedSettlementId)]);
    };
    rollbackAndReconcile([], groupId, error, reconcile, auth);
  }
  const { settlementId, ledgerVersion, eventId } = ack;
  if (getAuthGeneration() === auth) {
    refreshLedgerProjection(groupId).catch(() => undefined);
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
}): Promise<SettlementMutationAck> {
  const { groupId, operationId, from, toUserId, amountCents } = input;
  return confirmedSettlementWrite({
    groupId,
    kind: "settlement_recorded",
    write: () => appendSettlement({
      groupId,
      settlementId: operationId,
      operationId,
      fromKind: from.kind,
      fromId: from.id,
      toUserId,
      amountCents,
      allowOverpay: input.allowOverpay ?? false,
    }),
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
