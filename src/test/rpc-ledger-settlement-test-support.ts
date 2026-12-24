import { randomUUID } from "node:crypto";
import { hex } from "@/test/e2ee-rpc-test-support";
import type { Database } from "@/shared/backend/database";

export interface SettlementResult {
  settlementId: string;
  ledgerVersion: number;
  eventId: number | null;
}

export interface VoidResult {
  ledgerVersion: number;
  eventId: number;
}

export function settlementArgs(
  groupId: string,
  input: {
    fromKind?: "user" | "guest";
    fromId: string;
    toUserId: string;
    operationId?: string;
    settlementId?: string;
    epoch?: number;
    generation?: number;
    schemaVersion?: number;
    moneyCt?: string;
    signature?: string;
  },
): Database["public"]["Functions"]["append_settlement"]["Args"] {
  return {
    p_group_id: groupId,
    p_settlement_id: input.settlementId ?? randomUUID(),
    p_operation_id: input.operationId ?? randomUUID(),
    p_from_kind: input.fromKind ?? "user",
    p_from_id: input.fromId,
    p_to_user_id: input.toUserId,
    p_epoch: input.epoch ?? 1,
    p_author_generation: input.generation ?? 1,
    p_schema_version: input.schemaVersion ?? 1,
    p_money_ct: input.moneyCt ?? hex(32),
    p_signature: input.signature ?? hex(64),
    p_allow_overpay: false,
  };
}
