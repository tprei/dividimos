import { useAppStore } from "@/stores/app-store";
import type { MutationAck } from "@/types/ledger";
import { getAuthGeneration } from "./client";
import { refreshLedgerProjection, refreshLedgerSettlement } from "./encrypted-ledger-refresh";
import type { SettlementAppendAck } from "./ledger-append-args";
import { appendSettlement, appendSettlementVoid } from "./ledger-write";
import { notify, rollbackAndReconcile } from "./mutations";

export type SettlementMutationAck = MutationAck & { settlementId: string };

async function confirmedSettlementWrite(input: {
  groupId: string;
  write: () => Promise<SettlementAppendAck>;
}): Promise<SettlementMutationAck> {
  const { groupId } = input;
  const auth = getAuthGeneration();
  let ack: SettlementAppendAck;
  try {
    ack = await input.write();
  } catch (error) {
    if (getAuthGeneration() !== auth) throw error;
    rollbackAndReconcile([], groupId, error, refreshLedgerProjection);
  }
  const { settlementId, ledgerVersion, eventId } = ack;
  if (getAuthGeneration() === auth) {
    refreshLedgerProjection(groupId).catch(() => undefined);
    if (useAppStore.getState().settlementDetails[settlementId] !== undefined) {
      refreshLedgerSettlement(settlementId, groupId).catch(() => undefined);
    }
    if (eventId !== null) notify(eventId);
  }
  return { groupId, ledgerVersion, eventId, settlementId };
}

/** The operation id doubles as the settlement id, so a retry of the same payment can only ever store one. */
export function recordSettlement(input: {
  groupId: string;
  operationId: string;
  fromUserId: string;
  toUserId: string;
  amountCents: number;
  allowOverpay?: boolean;
}): Promise<SettlementMutationAck> {
  const { groupId, operationId, fromUserId, toUserId, amountCents } = input;
  return confirmedSettlementWrite({
    groupId,
    write: () => appendSettlement({
      groupId,
      settlementId: operationId,
      operationId,
      fromKind: "user",
      fromId: fromUserId,
      toUserId,
      amountCents,
      allowOverpay: input.allowOverpay ?? false,
    }),
  });
}

export function voidSettlement(groupId: string, settlementId: string): Promise<SettlementMutationAck> {
  return confirmedSettlementWrite({
    groupId,
    write: async () => ({ settlementId, ...(await appendSettlementVoid({ groupId, settlementId })) }),
  });
}
