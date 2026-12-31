import type { ActiveAccountKey, UserProfileWithKey } from "@/people/domain/account-key";
import { WireInt, PgByteaHex, wireDecoder } from "@/shared/kernel/wire";
import { USER_PROFILE_SHAPE } from "@/people/infrastructure/profile-wire";
import * as z from "zod/mini";

export const ACTIVE_ACCOUNT_KEY_SHAPE = {
  generation: WireInt.check(z.gte(1)),
  identityPublicKey: PgByteaHex,
  encryptionPublicKey: PgByteaHex,
  endorsement: z.nullable(PgByteaHex),
};

export const ActiveAccountKeySchema = z.strictObject(
  ACTIVE_ACCOUNT_KEY_SHAPE,
) satisfies z.ZodMiniType<ActiveAccountKey>;

export const decodeActiveAccountKey = wireDecoder(ActiveAccountKeySchema);

export const UserProfileWithKeySchema = z.pipe(
  z.strictObject({ ...USER_PROFILE_SHAPE, key: z.nullable(ActiveAccountKeySchema) }),
  z.transform(({ isBot, ...profile }) => ({ ...profile, isBot: isBot ?? false })),
) satisfies z.ZodMiniType<UserProfileWithKey>;

export const decodeUserProfileWithKey = wireDecoder(UserProfileWithKeySchema);
