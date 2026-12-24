import { z } from "zod/mini";
import type { ValidationResult } from "@/shared/kernel/result";
import { decodeWire, PgByteaHex, type Path, WireId, WireInt, WireString } from "@/shared/kernel/wire";
import type { WireIssue } from "@/shared/kernel/wire";

const DirectoryKeyRowSchema = z.strictObject({
  userId: WireId,
  generation: WireInt.check(z.gte(1)),
  identityPublicKey: PgByteaHex,
  encryptionPublicKey: PgByteaHex,
  endorsement: z.nullable(PgByteaHex),
  createdAt: WireString,
  supersededAt: z.nullable(WireString),
});

const DirectoryKeyRowListSchema = z.array(DirectoryKeyRowSchema);

const RegisteredKeysSchema = z.strictObject({
  generation: WireInt.check(z.gte(1)),
  deviceId: WireId,
});

export type DirectoryKeyRow = z.output<typeof DirectoryKeyRowSchema>;

export function decodeDirectoryKeyRows(
  raw: unknown,
  path: Path = [],
): ValidationResult<DirectoryKeyRow[], WireIssue> {
  return decodeWire(DirectoryKeyRowListSchema, raw, path);
}

export function decodeRegisteredKeys(
  raw: unknown,
  path: Path = [],
): ValidationResult<z.output<typeof RegisteredKeysSchema>, WireIssue> {
  return decodeWire(RegisteredKeysSchema, raw, path);
}
