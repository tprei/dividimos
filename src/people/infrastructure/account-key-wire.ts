import type { ActiveAccountKey, UserProfileWithKey } from "@/people/domain/account-key";
import { WireInt, PgByteaHex, type Path, type WireIssue, decodeWire } from "@/shared/kernel/wire";
import { USER_PROFILE_SHAPE } from "@/people/infrastructure/profile-wire";
import type { ValidationResult } from "@/shared/kernel/result";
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

export function decodeActiveAccountKey(
  raw: unknown,
  path: Path = [],
): ValidationResult<ActiveAccountKey, WireIssue> {
  return decodeWire(ActiveAccountKeySchema, raw, path);
}

export const UserProfileWithKeySchema = z.pipe(
  z.strictObject({ ...USER_PROFILE_SHAPE, key: z.nullable(ActiveAccountKeySchema) }),
  z.transform(({ isBot, ...profile }) => ({ ...profile, isBot: isBot ?? false })),
) satisfies z.ZodMiniType<UserProfileWithKey>;

export function decodeUserProfileWithKey(
  raw: unknown,
  path: Path = [],
): ValidationResult<UserProfileWithKey, WireIssue> {
  return decodeWire(UserProfileWithKeySchema, raw, path);
}
