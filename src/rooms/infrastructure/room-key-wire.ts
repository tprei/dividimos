import { PgByteaHex, WireId, WireInt, type Path, type WireIssue, decodeWire } from "@/lib/wire";
import type { ValidationResult } from "@/shared/kernel/result";
import type { LedgerRoomKey } from "@/types/assignment-room";
import { z } from "zod/mini";

const LedgerRoomKeySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("owner"), ct: PgByteaHex }),
  z.strictObject({
    kind: z.literal("group"),
    groupId: WireId,
    epoch: WireInt.check(z.gte(1)),
    ct: PgByteaHex,
  }),
]) satisfies z.ZodMiniType<LedgerRoomKey>;

export function decodeLedgerRoomKey(
  raw: unknown,
  path: Path = [],
): ValidationResult<LedgerRoomKey, WireIssue> {
  return decodeWire(LedgerRoomKeySchema, raw, path);
}
