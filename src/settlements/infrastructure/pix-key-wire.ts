import { PgByteaHex, type Path, type WireIssue, decodeWire, WireInt } from "@/shared/kernel/wire";
import type { MyPixCiphertext, GroupPixCiphertext } from "@/settlements/domain/pix-key";
import type { ValidationResult } from "@/shared/kernel/result";
import * as z from "zod/mini";

const MyPixSchema = z.strictObject({
  ct: z.nullable(PgByteaHex),
}) satisfies z.ZodMiniType<MyPixCiphertext>;

export function decodeMyPix(
  raw: unknown,
  path: Path = [],
): ValidationResult<MyPixCiphertext, WireIssue> {
  return decodeWire(MyPixSchema, raw, path);
}

const GroupPixSchema = z.nullable(
  z.strictObject({
    epoch: WireInt.check(z.gte(1)),
    ct: PgByteaHex,
  }),
) satisfies z.ZodMiniType<GroupPixCiphertext | null>;

export function decodeGroupPix(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupPixCiphertext | null, WireIssue> {
  return decodeWire(GroupPixSchema, raw, path);
}
