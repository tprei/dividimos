import { z } from "zod/mini";
import type { ValidationResult } from "@/shared/kernel/result";
import type {
  ConversationReadWatermark,
  LedgerConversation,
  LedgerEvent,
  LedgerPosition,
} from "@/conversations/domain/message";
import type { OnboardingAck } from "@/account/domain/onboarding-ack";
import type { LedgerRoomKey } from "@/types/assignment-room";
import type { GroupPixCiphertext, MyPixCiphertext } from "@/settlements/domain/pix-key";
import type {
  InviteLink,
  InvitePreview,
  IssuedLedgerClaim,
  LedgerClaimCapability,
  RevokedLedgerClaim,
} from "@/groups/domain/invitation";
import type { GroupKind } from "@/ledger/domain/expense-record";
import type { GroupMember, GroupWire } from "@/groups/domain/group";
import type { MemberStatus } from "@/groups/domain/group";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import type { EventKind } from "@/ledger/domain/event-kind";
import type { Me } from "@/people/domain/person";
import type { PageCursor } from "@/shared/kernel/page";
import type { WireIssue } from "../wire";
import {
  decodeWire,
  JsonObject,
  ok,
  PgByteaHex,
  rejectAt,
  type Path,
  WireBool,
  WireId,
  WireInt,
  WireString,
} from "@/lib/wire";
import { UserProfileSchema } from "./decode-expense";
import { MutationAckSchema } from "./decode-mutation-ack";
import { SealedRoomSummarySchema } from "./decode-sealed-room";
import { InviteProfileWireSchema } from "./decode-group-profile";
import type { AssignmentRoomAccess } from "@/types/assignment-room";

export type { WireIssue };

export {
  decodeExpensePayload,
  decodeActiveAccountKey,
  decodeUserProfile,
  decodeUserProfileWithKey,
} from "./decode-expense";

const GROUP_KINDS: readonly GroupKind[] = ["group", "dm"];
const MEMBER_STATUSES: readonly MemberStatus[] = ["invited", "accepted"];
const EVENT_KINDS: readonly EventKind[] = [
  "expense_created",
  "expense_edited",
  "expense_deleted",
  "expense_restored",
  "settlement_recorded",
  "settlement_voided",
  "member_invited",
  "member_joined",
  "member_left",
  "member_removed",
  "guest_claimed",
  "assignment_room_opened",
  "nudge",
];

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

export const GroupSchema = z.strictObject({
  id: WireId,
  kind: z.enum(GROUP_KINDS),
  creatorId: WireId,
  dmUserA: z.nullable(WireId),
  dmUserB: z.nullable(WireId),
  ledgerVersion: WireInt,
  createdAt: WireString,
}) satisfies z.ZodMiniType<GroupWire>;

export const GroupMemberSchema = z.strictObject({
  groupId: WireId,
  userId: WireId,
  status: z.enum(MEMBER_STATUSES),
  invitedBy: z.nullable(WireId),
  acceptedAt: z.nullable(WireString),
  user: UserProfileSchema,
}) satisfies z.ZodMiniType<GroupMember>;

const ROOM_ACCESS: readonly AssignmentRoomAccess[] = ["none", "joined", "removed"];

const LedgerPositionSchema = z.nullable(
  z.strictObject({
    seq: WireInt,
    versionNo: z.nullable(WireInt),
  }),
) satisfies z.ZodMiniType<LedgerPosition | null>;

const LedgerEventSchema = z.pipe(
  z.strictObject({
    id: WireInt,
    groupId: WireId,
    actorId: z.nullable(WireId),
    kind: z.enum(EVENT_KINDS),
    expenseId: z.nullable(WireId),
    settlementId: z.nullable(WireId),
    subjectUserId: z.nullable(WireId),
    payload: JsonObject,
    createdAt: WireString,
    actor: z.nullable(UserProfileSchema),
    assignmentRoom: z.optional(z.nullable(SealedRoomSummarySchema)),
    assignmentRoomAccess: z.optional(z.enum(ROOM_ACCESS)),
    ledgerPosition: LedgerPositionSchema,
  }),
  z.transform(({ assignmentRoom, assignmentRoomAccess, ...event }) => ({
    ...event,
    ...(assignmentRoom === undefined ? {} : { assignmentRoom }),
    ...(assignmentRoomAccess === undefined ? {} : { assignmentRoomAccess }),
  })),
) satisfies z.ZodMiniType<LedgerEvent>;

export function decodeLedgerEvents(raw: unknown, path: Path = []): ValidationResult<LedgerEvent[], WireIssue> {
  return decodeWire(z.array(LedgerEventSchema), raw, path);
}

export function decodeMutationAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<MutationAck, WireIssue> {
  return decodeWire(MutationAckSchema, raw, path);
}

const InviteLinkSchema = z.strictObject({
  groupId: WireId,
  token: WireId,
  expiresAt: z.nullable(WireString),
  maxUses: z.nullable(WireInt),
}) satisfies z.ZodMiniType<InviteLink>;

export function decodeInviteLink(
  raw: unknown,
  path: Path = [],
): ValidationResult<InviteLink, WireIssue> {
  return decodeWire(InviteLinkSchema, raw, path);
}

const InvitePreviewSchema = z.strictObject({
  memberCount: z.nullable(WireInt),
  creatorName: z.nullable(WireString),
  valid: WireBool,
  groupId: z.nullable(WireId),
  currentEpoch: z.nullable(WireInt.check(z.gte(1))),
  sealedKeyring: z.nullable(PgByteaHex),
  profilePreview: InviteProfileWireSchema,
}) satisfies z.ZodMiniType<InvitePreview>;

export function decodeInvitePreview(
  raw: unknown,
  path: Path = [],
): ValidationResult<InvitePreview, WireIssue> {
  return decodeWire(InvitePreviewSchema, raw, path);
}

const LedgerClaimCapabilitySchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("not_found") }),
  z.strictObject({ status: z.literal("already_claimed") }),
  z.strictObject({
    status: z.literal("ready"),
    guestId: WireId,
    versionNo: WireInt.check(z.gte(1)),
    groupId: WireId,
    currentEpoch: WireInt.check(z.gte(1)),
    sealedKeyring: PgByteaHex,
    sealedPreview: PgByteaHex,
  }),
]) satisfies z.ZodMiniType<LedgerClaimCapability>;

export function decodeLedgerClaimCapability(
  raw: unknown,
  path: Path = [],
): ValidationResult<LedgerClaimCapability, WireIssue> {
  return decodeWire(LedgerClaimCapabilitySchema, raw, path);
}

const IssuedLedgerClaimSchema = z.strictObject({
  token: WireString.check(z.regex(/^gst1_[A-Za-z0-9_-]{43}$/)),
  expiresAt: WireString.check(z.refine((value) => Number.isFinite(Date.parse(value)))),
}) satisfies z.ZodMiniType<IssuedLedgerClaim>;

export function decodeIssuedLedgerClaim(
  raw: unknown,
  path: Path = [],
): ValidationResult<IssuedLedgerClaim, WireIssue> {
  return decodeWire(IssuedLedgerClaimSchema, raw, path);
}

const RevokedLedgerClaimSchema = z.strictObject({
  guestId: WireId,
}) satisfies z.ZodMiniType<RevokedLedgerClaim>;

export function decodeRevokedLedgerClaim(
  raw: unknown,
  path: Path = [],
): ValidationResult<RevokedLedgerClaim, WireIssue> {
  return decodeWire(RevokedLedgerClaimSchema, raw, path);
}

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

/**
 * Cursors are compared against PostgreSQL `(created_at, id)` tuples, so the
 * timestamp must survive the round trip at full microsecond precision.
 * Date-based parsing truncates to milliseconds and would skip or repeat rows
 * sharing a millisecond, so this normalizes the text instead.
 */
export const CanonicalTimestamp = z.pipe(
  WireString,
  z.transform((raw, ctx) => canonicalTimestampText(raw) ?? rejectAt(ctx, [])),
);

function canonicalTimestampText(raw: string): string | null {
  const match =
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(raw);
  if (!match) return null;

  const [, date, time, fraction = "", zone] = match;
  if (fraction.length > 6) return null;
  if (zone !== "Z" && !/^[+-]00(?::?00)?$/.test(zone)) return null;

  return `${date}T${time}.${fraction.padEnd(6, "0")}Z`;
}

export function canonicalizeTimestamp(
  raw: unknown,
  path: Path,
): ValidationResult<string, WireIssue> {
  return decodeWire(CanonicalTimestamp, raw, path);
}

const MessageCursorSchema = z.nullable(
  z.strictObject({
    createdAt: CanonicalTimestamp,
    id: WireId,
  }),
) satisfies z.ZodMiniType<PageCursor | null>;

/** Event ids are PostgreSQL bigints; JSON delivers them as numbers. */
const EventCursorSchema = z.nullable(
  z.strictObject({
    createdAt: CanonicalTimestamp,
    id: z.pipe(
      z.int().check(z.gte(1)),
      z.transform((eventId) => String(eventId)),
    ),
  }),
) satisfies z.ZodMiniType<PageCursor | null>;

const ReadWatermarkSchema = z.nullable(
  z.strictObject({
    lastReadAt: CanonicalTimestamp,
    lastReadMessageId: WireId,
  }),
) satisfies z.ZodMiniType<ConversationReadWatermark | null>;

const ConversationPageSchema = z.strictObject({
  messages: z.custom<unknown[]>((value) => Array.isArray(value)),
  messageCursor: MessageCursorSchema,
  messagesComplete: WireBool,
  events: z.array(LedgerEventSchema),
  eventCursor: EventCursorSchema,
  eventsComplete: WireBool,
  readWatermark: ReadWatermarkSchema,
});

export function decodeConversationPage<M>(
  raw: unknown,
  path: Path,
  decodeMessage: (message: unknown, messagePath: Path) => ValidationResult<M, WireIssue>,
): ValidationResult<Omit<LedgerConversation, "messages"> & { messages: M[] }, WireIssue> {
  const page = decodeWire(ConversationPageSchema, raw, path);
  if (!page.ok) return page;

  const messages: M[] = [];
  for (const [index, message] of page.value.messages.entries()) {
    const decoded = decodeMessage(message, [...path, "messages", index]);
    if (!decoded.ok) return decoded;
    messages.push(decoded.value);
  }

  return ok({ ...page.value, messages });
}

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

const OnboardingAckSchema = z.strictObject({
  kind: z.enum(["completed", "already_completed"]),
}) satisfies z.ZodMiniType<OnboardingAck>;

export function decodeOnboardingAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<OnboardingAck, WireIssue> {
  return decodeWire(OnboardingAckSchema, raw, path);
}
