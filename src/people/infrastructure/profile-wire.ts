import { WireId, WireString, WireBool, type Path, type WireIssue, decodeWire } from "@/shared/kernel/wire";
import type { Me, UserProfile } from "@/people/domain/person";
import type { ValidationResult } from "@/shared/kernel/result";
import { z } from "zod/mini";

export const USER_PROFILE_SHAPE = {
  id: WireId,
  handle: WireString,
  name: WireString,
  avatarUrl: z.nullable(WireString),
  // isBot is optional on the wire; an absent key decodes as false.
  isBot: z.exactOptional(WireBool),
};

export const UserProfileSchema = z.pipe(
  z.strictObject(USER_PROFILE_SHAPE),
  z.transform(({ isBot, ...profile }) => ({ ...profile, isBot: isBot ?? false })),
) satisfies z.ZodMiniType<UserProfile>;

export const UserProfilesSchema = z.array(UserProfileSchema);

export function decodeUserProfile(
  raw: unknown,
  path: Path = [],
): ValidationResult<UserProfile, WireIssue> {
  return decodeWire(UserProfileSchema, raw, path);
}

export function decodeUserProfiles(
  raw: unknown,
  path: Path = [],
): ValidationResult<UserProfile[], WireIssue> {
  return decodeWire(UserProfilesSchema, raw, path);
}

const NotificationPreferencesSchema = z.strictObject({
  expenses: z.exactOptional(WireBool),
  settlements: z.exactOptional(WireBool),
  nudges: z.exactOptional(WireBool),
  groups: z.exactOptional(WireBool),
  messages: z.exactOptional(WireBool),
});

export const MeSchema = z.pipe(
  z.strictObject({
    id: WireId,
    handle: WireString,
    name: WireString,
    avatarUrl: z.nullable(WireString),
    isBot: z.exactOptional(WireBool),
    email: WireString,
    onboarded: WireBool,
    notificationPreferences: NotificationPreferencesSchema,
  }),
  z.transform(({ isBot, ...me }) => ({ ...me, isBot: isBot ?? false })),
) satisfies z.ZodMiniType<Me>;

export function decodeMe(
  raw: unknown,
  path: Path = [],
): ValidationResult<Me, WireIssue> {
  return decodeWire(MeSchema, raw, path);
}
