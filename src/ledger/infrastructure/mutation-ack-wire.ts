import * as z from "zod/mini";
import { decodeWire, WireBool, WireId, WireInt, type WireIssue, type Path } from "@/shared/kernel/wire";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import type { ValidationResult } from "@/shared/kernel/result";

export const MutationAckSchema = z.pipe(
  z.strictObject({
    groupId: WireId,
    ledgerVersion: WireInt,
    eventId: z.nullable(WireInt),
    expenseId: z.optional(WireId),
    versionNo: z.optional(WireInt),
    settlementId: z.optional(WireId),
    created: z.optional(WireBool),
  }),
  z.transform(({ expenseId, versionNo, settlementId, created, ...ack }): MutationAck => {
    const result: MutationAck = { ...ack };
    if (expenseId !== undefined) result.expenseId = expenseId;
    if (versionNo !== undefined) result.versionNo = versionNo;
    if (settlementId !== undefined) result.settlementId = settlementId;
    if (created !== undefined) result.created = created;
    return result;
  }),
);

export function decodeMutationAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<MutationAck, WireIssue> {
  return decodeWire(MutationAckSchema, raw, path);
}
