import { WireId, WireString, WireBool, wireDecoder } from "@/shared/kernel/wire";
import type { Me, Person } from "@/people/domain/person";
import * as z from "zod/mini";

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
) satisfies z.ZodMiniType<Person>;

export const UserProfilesSchema = z.array(UserProfileSchema);

export const decodeUserProfile = wireDecoder(UserProfileSchema);

export const decodeUserProfiles = wireDecoder(UserProfilesSchema);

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

export const decodeMe = wireDecoder(MeSchema);
