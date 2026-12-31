import { PgByteaHex, wireDecoder, WireId, WireInt } from "@/shared/kernel/wire";
import type { MyPixCiphertext, MyPixCopy, GroupPixCiphertext } from "@/settlements/domain/pix-key";
import * as z from "zod/mini";

const MyPixSchema = z.strictObject({
  ct: z.nullable(PgByteaHex),
}) satisfies z.ZodMiniType<MyPixCiphertext>;

export const decodeMyPix = wireDecoder(MyPixSchema);

const MyPixCopiesSchema = z.array(
  z.strictObject({
    groupId: WireId,
    epoch: WireInt.check(z.gte(1)),
    ct: PgByteaHex,
  }),
) satisfies z.ZodMiniType<MyPixCopy[]>;

export const decodeMyPixCopies = wireDecoder(MyPixCopiesSchema);

const GroupPixSchema = z.nullable(
  z.strictObject({
    epoch: WireInt.check(z.gte(1)),
    ct: PgByteaHex,
  }),
) satisfies z.ZodMiniType<GroupPixCiphertext | null>;

export const decodeGroupPix = wireDecoder(GroupPixSchema);
