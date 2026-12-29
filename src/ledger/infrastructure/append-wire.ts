import * as z from "zod/mini";
import { toPgBytea } from "@/shared/kernel/bytes";
import type { ValidationResult } from "@/shared/kernel/result";
import { decodeWire, WireId, WireInt, type Path, type WireIssue } from "@/shared/kernel/wire";
import type { SealedExpenseVersion, SettlementEnvelope, SettlementVoidEnvelope } from "@/ledger/infrastructure/fact-envelope";
import type { SealedSettlementBill } from "@/ledger/infrastructure/settlement-bill";
import type { Database } from "@/shared/backend/database";

type Args<N extends keyof Database["public"]["Functions"]> = Database["public"]["Functions"][N]["Args"];

export type ExpenseVersionArgs = Args<"append_expense_version">;

type SettlementCall = Database["public"]["Functions"]["append_settlement"];

export type SettlementVersionArgs = Exclude<SettlementCall, { Args: { p_bill_ct: string } }>["Args"];

type BillSettlementArgs = Extract<SettlementCall, { Args: { p_bill_ct: string } }>["Args"];

export type SettlementVoidArgs = Args<"append_settlement_void">;

export function expenseVersionArgs(
  sealed: SealedExpenseVersion,
  input: { clientId?: string; expectedVersionNo?: number; receiptDigest?: Uint8Array },
): ExpenseVersionArgs {
  const args: ExpenseVersionArgs = {
    p_group_id: sealed.groupId,
    p_expense_id: sealed.expenseId,
    p_version_no: sealed.versionNo,
    p_epoch: sealed.epoch,
    p_author_generation: sealed.authorGeneration,
    p_schema_version: sealed.schemaVersion,
    p_lifecycle: sealed.lifecycle,
    p_participant_user_ids: sealed.participantUserIds,
    p_money_ct: toPgBytea(sealed.moneyCt),
    p_content_ct: toPgBytea(sealed.contentCt),
    p_prev_hash: toPgBytea(sealed.prevHash),
    p_signature: toPgBytea(sealed.signature),
    p_version_hash: toPgBytea(sealed.versionHash),
    p_guest_ids: sealed.guestIds,
  };
  if (input.clientId !== undefined) args.p_client_id = input.clientId;
  if (input.expectedVersionNo !== undefined) args.p_expected_version_no = input.expectedVersionNo;
  if (input.receiptDigest !== undefined) args.p_receipt_digest = toPgBytea(input.receiptDigest);
  return args;
}

export function settlementArgs(sealed: SettlementEnvelope, allowOverpay: boolean): SettlementVersionArgs {
  return {
    p_group_id: sealed.groupId,
    p_settlement_id: sealed.settlementId,
    p_operation_id: sealed.operationId,
    p_from_kind: sealed.fromKind,
    p_from_id: sealed.fromId,
    p_to_user_id: sealed.toUserId,
    p_epoch: sealed.epoch,
    p_author_generation: sealed.authorGeneration,
    p_schema_version: sealed.schemaVersion,
    p_money_ct: toPgBytea(sealed.moneyCt),
    p_signature: toPgBytea(sealed.signature),
    p_allow_overpay: allowOverpay,
  };
}

export function billSettlementArgs(
  sealed: SettlementEnvelope,
  allowOverpay: boolean,
  bill: SealedSettlementBill,
): BillSettlementArgs {
  return {
    ...settlementArgs(sealed, allowOverpay),
    p_bill_ct: toPgBytea(bill.ct),
    p_bill_signature: toPgBytea(bill.signature),
  };
}

export function settlementVoidArgs(sealed: SettlementVoidEnvelope): Args<"append_settlement_void"> {
  return {
    p_settlement_id: sealed.settlementId,
    p_author_generation: sealed.authorGeneration,
    p_signature: toPgBytea(sealed.signature),
  };
}

const ExpenseAppendAckSchema = z.strictObject({
  expenseId: WireId,
  versionNo: WireInt,
  ledgerVersion: WireInt,
  eventId: z.nullable(WireInt),
});

const SettlementAppendAckSchema = z.strictObject({
  settlementId: WireId,
  ledgerVersion: WireInt,
  eventId: z.nullable(WireInt),
});

const SettlementVoidAckSchema = z.strictObject({
  ledgerVersion: WireInt,
  eventId: z.nullable(WireInt),
});

export type ExpenseAppendAck = z.output<typeof ExpenseAppendAckSchema>;
export type SettlementAppendAck = z.output<typeof SettlementAppendAckSchema>;
export type SettlementVoidAck = z.output<typeof SettlementVoidAckSchema>;

export function decodeExpenseAppendAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<ExpenseAppendAck, WireIssue> {
  return decodeWire(ExpenseAppendAckSchema, raw, path);
}

export function decodeSettlementAppendAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<SettlementAppendAck, WireIssue> {
  return decodeWire(SettlementAppendAckSchema, raw, path);
}

export function decodeSettlementVoidAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<SettlementVoidAck, WireIssue> {
  return decodeWire(SettlementVoidAckSchema, raw, path);
}
