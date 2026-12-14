import { toPgBytea } from "@/lib/e2ee/bytes";
import type { ValidationResult } from "@/lib/expense-money";
import { fail, ok, type Path } from "@/lib/wire";
import { exactKeys, id, int, isRecord, nullableInt } from "@/lib/ledger/decode-expense";
import type { SealedExpenseVersion, SettlementEnvelope, SettlementVoidEnvelope } from "@/lib/ledger/facts/envelope";
import type { Database } from "@/types/database";
import type { WireIssue } from "@/types/ledger";

type Args<N extends keyof Database["public"]["Functions"]> = Database["public"]["Functions"][N]["Args"];

export type ExpenseVersionArgs = Args<"append_expense_version">;

export type SettlementVersionArgs = Args<"append_settlement">;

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

export function settlementVoidArgs(sealed: SettlementVoidEnvelope): Args<"append_settlement_void"> {
  return {
    p_settlement_id: sealed.settlementId,
    p_author_generation: sealed.authorGeneration,
    p_signature: toPgBytea(sealed.signature),
  };
}

export type ExpenseAppendAck = { expenseId: string; versionNo: number; ledgerVersion: number; eventId: number | null };
export type SettlementAppendAck = { settlementId: string; ledgerVersion: number; eventId: number | null };
export type SettlementVoidAck = { ledgerVersion: number; eventId: number | null };

const EXPENSE_ACK_KEYS = ["expenseId", "versionNo", "ledgerVersion", "eventId"] as const;
const SETTLEMENT_ACK_KEYS = ["settlementId", "ledgerVersion", "eventId"] as const;
const SETTLEMENT_VOID_ACK_KEYS = ["ledgerVersion", "eventId"] as const;

export function decodeExpenseAppendAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<ExpenseAppendAck, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, EXPENSE_ACK_KEYS, path);
  if (!keys.ok) return keys;
  const expenseId = id(raw.expenseId, [...path, "expenseId"]);
  if (!expenseId.ok) return expenseId;
  const versionNo = int(raw.versionNo, [...path, "versionNo"]);
  if (!versionNo.ok) return versionNo;
  const ack = decodeSeqAndEvent(raw, path);
  if (!ack.ok) return ack;
  return ok({ expenseId: expenseId.value, versionNo: versionNo.value, ...ack.value });
}

export function decodeSettlementAppendAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<SettlementAppendAck, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, SETTLEMENT_ACK_KEYS, path);
  if (!keys.ok) return keys;
  const settlementId = id(raw.settlementId, [...path, "settlementId"]);
  if (!settlementId.ok) return settlementId;
  const ack = decodeSeqAndEvent(raw, path);
  if (!ack.ok) return ack;
  return ok({ settlementId: settlementId.value, ...ack.value });
}

export function decodeSettlementVoidAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<SettlementVoidAck, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, SETTLEMENT_VOID_ACK_KEYS, path);
  if (!keys.ok) return keys;
  return decodeSeqAndEvent(raw, path);
}

function decodeSeqAndEvent(raw: Record<string, unknown>, path: Path): ValidationResult<SettlementVoidAck, WireIssue> {
  const ledgerVersion = int(raw.ledgerVersion, [...path, "ledgerVersion"]);
  if (!ledgerVersion.ok) return ledgerVersion;
  const eventId = nullableInt(raw.eventId, [...path, "eventId"]);
  if (!eventId.ok) return eventId;
  return ok({ ledgerVersion: ledgerVersion.value, eventId: eventId.value });
}
