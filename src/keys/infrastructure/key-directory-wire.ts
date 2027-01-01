import * as z from "zod/mini";
import { PgByteaHex, wireDecoder, WireId, WireInt, WireString } from "@/shared/kernel/wire";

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

export const decodeDirectoryKeyRows = wireDecoder(DirectoryKeyRowListSchema);

export const decodeRegisteredKeys = wireDecoder(RegisteredKeysSchema);
