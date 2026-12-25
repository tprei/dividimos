import { PgByteaHex, WireId, WireInt, type Path, type WireIssue, decodeWire } from "@/shared/kernel/wire";
import type { ValidationResult } from "@/shared/kernel/result";
import type { LedgerRoomKey } from "@/rooms/domain/room";
import * as z from "zod/mini";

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
