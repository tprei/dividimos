import { z } from "zod/mini";
import type { ValidationResult } from "@/lib/expense-money";
import { isItemIconKey } from "@/lib/item-icons";
import {
  decodeWire,
  fail,
  ok,
  type Path,
  PgByteaHex,
  WireBool,
  WireId,
  WireInt,
  WireString,
} from "@/lib/wire";
import type {
  ActiveAccountKey,
  ChangeSummary,
  ExpenseItemAssignmentPayload,
  ExpenseItemPayload,
  ExpensePayerPayload,
  ExpensePayload,
  ExpenseSplitMethod,
  ParticipantRef,
  UserProfile,
  UserProfileWithKey,
  WireIssue,
} from "@/types/ledger";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function exactKeys(
  raw: Record<string, unknown>,
  expected: readonly string[],
  path: Path,
  /**
   * Keys that may appear but are not required. Rows written before a field
   * existed do not carry it, and refusing them would make old expenses
   * unreadable.
   */
  optional: readonly string[] = [],
): ValidationResult<true, WireIssue> {
  for (let i = 0; i < expected.length; i++) {
    if (!(expected[i] in raw)) return fail([...path, expected[i]]);
  }
  const keys = Object.keys(raw);
  for (let i = 0; i < keys.length; i++) {
    if (!expected.includes(keys[i]) && !optional.includes(keys[i])) {
      return fail([...path, keys[i]]);
    }
  }
  return ok(true);
}

export function str(val: unknown, path: Path): ValidationResult<string, WireIssue> {
  return typeof val === "string" ? ok(val) : fail(path);
}

export function id(val: unknown, path: Path): ValidationResult<string, WireIssue> {
  return typeof val === "string" && val.length > 0 ? ok(val) : fail(path);
}

export function nullableStr(
  val: unknown,
  path: Path,
): ValidationResult<string | null, WireIssue> {
  return val === null ? ok(null) : typeof val === "string" ? ok(val) : fail(path);
}

export function nullableId(
  val: unknown,
  path: Path,
): ValidationResult<string | null, WireIssue> {
  return val === null ? ok(null) : typeof val === "string" && val.length > 0 ? ok(val) : fail(path);
}

export function int(val: unknown, path: Path): ValidationResult<number, WireIssue> {
  return typeof val === "number" && Number.isFinite(val) && Number.isInteger(val)
    ? ok(val)
    : fail(path);
}

export function nullableInt(
  val: unknown,
  path: Path,
): ValidationResult<number | null, WireIssue> {
  return val === null
    ? ok(null)
    : typeof val === "number" && Number.isFinite(val) && Number.isInteger(val)
      ? ok(val)
      : fail(path);
}

export function bool(val: unknown, path: Path): ValidationResult<boolean, WireIssue> {
  return typeof val === "boolean" ? ok(val) : fail(path);
}

export function oneOf<T extends string>(
  val: unknown,
  allowed: readonly T[],
  path: Path,
): ValidationResult<T, WireIssue> {
  return typeof val === "string" && (allowed as readonly string[]).includes(val)
    ? ok(val as T)
    : fail(path);
}

export function arrayOf<T>(
  raw: unknown,
  path: Path,
  decoder: (item: unknown, itemPath: Path) => ValidationResult<T, WireIssue>,
): ValidationResult<T[], WireIssue> {
  if (!Array.isArray(raw)) return fail(path);
  const result: T[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = decoder(raw[i], [...path, i]);
    if (!item.ok) return item;
    result.push(item.value);
  }
  return ok(result);
}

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

export function pgBytea(val: unknown, path: Path): ValidationResult<string, WireIssue> {
  return typeof val === "string" && /^\\x([0-9a-f]{2})+$/.test(val) ? ok(val) : fail(path);
}

export function nullablePgBytea(
  val: unknown,
  path: Path,
): ValidationResult<string | null, WireIssue> {
  return val === null ? ok(null) : pgBytea(val, path);
}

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

export const ExpenseItemPayloadSchema = z.pipe(
  z.strictObject({
    description: WireString,
    quantityMilliunits: WireInt,
    unitPriceCents: WireInt,
    totalPriceCents: WireInt,
    icon: z.optional(z.custom<string>(isItemIconKey)),
  }),
  z.transform(({ icon, ...item }) => (icon === undefined ? item : { ...item, icon })),
) satisfies z.ZodMiniType<ExpenseItemPayload>;

export function decodeExpenseItemPayload(
  raw: unknown,
  path: Path = [],
): ValidationResult<ExpenseItemPayload, WireIssue> {
  return decodeWire(ExpenseItemPayloadSchema, raw, path);
}

export const ParticipantRefSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("user"), userId: WireId }),
  z.strictObject({
    kind: z.literal("guest"),
    guestId: z.nullable(WireId),
    displayName: WireString,
  }),
]) satisfies z.ZodMiniType<ParticipantRef>;

export function decodeParticipantRef(
  raw: unknown,
  path: Path = [],
): ValidationResult<ParticipantRef, WireIssue> {
  return decodeWire(ParticipantRefSchema, raw, path);
}

export const ExpensePayerPayloadSchema = z.strictObject({
  participantIndex: WireInt,
  amountCents: WireInt,
});

export function decodeExpensePayerPayload(
  raw: unknown,
  path: Path = [],
): ValidationResult<ExpensePayerPayload, WireIssue> {
  return decodeWire(ExpensePayerPayloadSchema, raw, path);
}

export const ExpenseItemAssignmentPayloadSchema = z.strictObject({
  itemIndex: WireInt,
  participantIndex: WireInt,
  amountCents: WireInt,
});

export function decodeExpenseItemAssignmentPayload(
  raw: unknown,
  path: Path = [],
): ValidationResult<ExpenseItemAssignmentPayload, WireIssue> {
  return decodeWire(ExpenseItemAssignmentPayloadSchema, raw, path);
}

const SPLIT_METHODS: readonly ExpenseSplitMethod[] = ["equal", "percentage", "fixed"];

export const ExpensePayloadSchema = z.pipe(
  z.strictObject({
    items: z.array(ExpenseItemPayloadSchema),
    participants: z.array(ParticipantRefSchema),
    shares: z.array(WireInt),
    payers: z.array(ExpensePayerPayloadSchema),
    itemAssignments: z.nullable(z.array(ExpenseItemAssignmentPayloadSchema)),
    // Versions written before the method was recorded have no key at all, and
    // the server sends null when it does not apply, so both mean "not stated".
    splitMethod: z.optional(z.nullable(z.enum(SPLIT_METHODS))),
  }),
  z.transform(({ splitMethod, ...payload }) => ({ ...payload, splitMethod: splitMethod ?? null })),
) satisfies z.ZodMiniType<ExpensePayload>;

export function decodeExpensePayload(
  raw: unknown,
  path: Path = [],
): ValidationResult<ExpensePayload, WireIssue> {
  return decodeWire(ExpensePayloadSchema, raw, path);
}

export const ChangeSummarySchema = z.strictObject({
  title: z.nullable(z.tuple([WireString, WireString])),
  totalCents: z.nullable(z.tuple([WireInt, WireInt])),
  participantsAdded: z.array(WireString),
  participantsRemoved: z.array(WireString),
  payersChanged: WireBool,
}) satisfies z.ZodMiniType<ChangeSummary>;

export function decodeChangeSummary(
  raw: unknown,
  path: Path = [],
): ValidationResult<ChangeSummary, WireIssue> {
  return decodeWire(ChangeSummarySchema, raw, path);
}
