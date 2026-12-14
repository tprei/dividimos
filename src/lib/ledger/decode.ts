import { z } from "zod/mini";
import type { ValidationResult } from "@/lib/expense-money";
import type {
  PageCursor,
  ConversationReadWatermark,
  EventKind,
  GroupEvent,
  GroupKind,
  GroupMember,
  GroupWire,
  InviteLink,
  InvitePreview,
  IssuedLedgerClaim,
  OnboardingAck,
  LedgerClaimCapability,
  LedgerConversation,
  LedgerEvent,
  LedgerPosition,
  LedgerRoomKey,
  GroupPixCiphertext,
  Me,
  MemberStatus,
  MutationAck,
  MyPixCiphertext,
  RevokedLedgerClaim,
  WireIssue,
} from "@/types/ledger";
import {
  decodeWire,
  fail,
  ok,
  PgByteaHex,
  type Path,
  WireBool,
  WireId,
  WireInt,
  WireString,
} from "@/lib/wire";
import {
  arrayOf,
  bool,
  decodeUserProfile,
  exactKeys,
  id,
  int,
  isRecord,
  nullableId,
  nullableInt,
  oneOf,
  str,
  UserProfileSchema,
} from "./decode-expense";
import { MutationAckSchema } from "./decode-mutation-ack";
import { decodeSealedRoomSummary } from "./decode-sealed-room";
import { InviteProfileWireSchema } from "./decode-group-profile";
import type { AssignmentRoomAccess } from "@/types/assignment-room";

export type { WireIssue };

export {
  decodeExpensePayload,
  decodeActiveAccountKey,
  decodeUserProfile,
  decodeUserProfileWithKey,
  pgBytea,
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

export function decodeGroup(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupWire, WireIssue> {
  return decodeWire(GroupSchema, raw, path);
}

export const GroupMemberSchema = z.strictObject({
  groupId: WireId,
  userId: WireId,
  status: z.enum(MEMBER_STATUSES),
  invitedBy: z.nullable(WireId),
  acceptedAt: z.nullable(WireString),
  user: UserProfileSchema,
}) satisfies z.ZodMiniType<GroupMember>;

export function decodeGroupMember(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupMember, WireIssue> {
  return decodeWire(GroupMemberSchema, raw, path);
}

const EVENT_ENVELOPE_KEYS = [
  "id",
  "groupId",
  "actorId",
  "kind",
  "expenseId",
  "settlementId",
  "subjectUserId",
  "payload",
  "createdAt",
  "actor",
] as const;
const LEDGER_EVENT_KEYS = [...EVENT_ENVELOPE_KEYS, "ledgerPosition"] as const;

const GROUP_EVENT_OPTIONAL_KEYS = ["assignmentRoom", "assignmentRoomAccess"] as const;
const ROOM_ACCESS: readonly AssignmentRoomAccess[] = ["none", "joined", "removed"];

function decodeEventEnvelope(
  raw: Record<string, unknown>,
  path: Path,
): ValidationResult<Omit<GroupEvent, "expenseTitle">, WireIssue> {
  const eid = int(raw.id, [...path, "id"]);
  if (!eid.ok) return eid;
  const gid = id(raw.groupId, [...path, "groupId"]);
  if (!gid.ok) return gid;
  const aid = nullableId(raw.actorId, [...path, "actorId"]);
  if (!aid.ok) return aid;
  const kind = oneOf(raw.kind, EVENT_KINDS, [...path, "kind"]);
  if (!kind.ok) return kind;
  const expId = nullableId(raw.expenseId, [...path, "expenseId"]);
  if (!expId.ok) return expId;
  const setId = nullableId(raw.settlementId, [...path, "settlementId"]);
  if (!setId.ok) return setId;
  const subId = nullableId(raw.subjectUserId, [...path, "subjectUserId"]);
  if (!subId.ok) return subId;

  if (!isRecord(raw.payload)) return fail([...path, "payload"]);
  const payload = raw.payload;

  const ca = str(raw.createdAt, [...path, "createdAt"]);
  if (!ca.ok) return ca;

  let actor: GroupEvent["actor"] = null;
  if (raw.actor !== null) {
    const actorRes = decodeUserProfile(raw.actor, [...path, "actor"]);
    if (!actorRes.ok) return actorRes;
    actor = actorRes.value;
  }

  let decoded: Omit<GroupEvent, "expenseTitle"> = {
    id: eid.value,
    groupId: gid.value,
    actorId: aid.value,
    kind: kind.value,
    expenseId: expId.value,
    settlementId: setId.value,
    subjectUserId: subId.value,
    payload,
    createdAt: ca.value,
    actor,
  };
  if (raw.assignmentRoom === null) {
    decoded = { ...decoded, assignmentRoom: null };
  } else if (raw.assignmentRoom !== undefined) {
    const room = decodeSealedRoomSummary(raw.assignmentRoom, [...path, "assignmentRoom"]);
    if (!room.ok) return room;
    decoded = { ...decoded, assignmentRoom: room.value };
  }
  if (raw.assignmentRoomAccess !== undefined) {
    const access = oneOf(raw.assignmentRoomAccess, ROOM_ACCESS, [...path, "assignmentRoomAccess"]);
    if (!access.ok) return access;
    decoded = { ...decoded, assignmentRoomAccess: access.value };
  }
  return ok(decoded);
}

function decodeLedgerPosition(raw: unknown, path: Path): ValidationResult<LedgerPosition | null, WireIssue> {
  if (raw === null) return ok(null);
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, ["seq", "versionNo"], path);
  if (!k.ok) return k;
  const seq = int(raw.seq, [...path, "seq"]);
  if (!seq.ok) return seq;
  const versionNo = nullableInt(raw.versionNo, [...path, "versionNo"]);
  return versionNo.ok ? ok({ seq: seq.value, versionNo: versionNo.value }) : versionNo;
}

export function decodeLedgerEvent(raw: unknown, path: Path = []): ValidationResult<LedgerEvent, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, LEDGER_EVENT_KEYS, path, GROUP_EVENT_OPTIONAL_KEYS);
  if (!k.ok) return k;
  const envelope = decodeEventEnvelope(raw, path);
  if (!envelope.ok) return envelope;
  const position = decodeLedgerPosition(raw.ledgerPosition, [...path, "ledgerPosition"]);
  return position.ok ? ok({ ...envelope.value, ledgerPosition: position.value }) : position;
}

export function decodeLedgerEvents(raw: unknown, path: Path = []): ValidationResult<LedgerEvent[], WireIssue> {
  return arrayOf(raw, path, decodeLedgerEvent);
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

const CONVERSATION_KEYS = [
  "messages",
  "messageCursor",
  "messagesComplete",
  "events",
  "eventCursor",
  "eventsComplete",
  "readWatermark",
] as const;
const CURSOR_KEYS = ["createdAt", "id"] as const;

const READ_WATERMARK_KEYS = ["lastReadAt", "lastReadMessageId"] as const;

/**
 * Cursors are compared against PostgreSQL `(created_at, id)` tuples, so the
 * timestamp must survive the round trip at full microsecond precision.
 * Date-based parsing truncates to milliseconds and would skip or repeat rows
 * sharing a millisecond, so this normalizes the text instead.
 */
export function canonicalizeTimestamp(
  raw: unknown,
  path: Path,
): ValidationResult<string, WireIssue> {
  if (typeof raw !== "string") return fail(path);
  const match =
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(raw);
  if (!match) return fail(path);

  const [, date, time, fraction = "", zone] = match;
  if (fraction.length > 6) return fail(path);
  if (zone !== "Z" && !/^[+-]00(?::?00)?$/.test(zone)) return fail(path);

  return ok(`${date}T${time}.${fraction.padEnd(6, "0")}Z`);
}

function decodePageCursor(
  raw: unknown,
  path: Path,
  decodeId: (value: unknown, idPath: Path) => ValidationResult<string, WireIssue>,
): ValidationResult<PageCursor | null, WireIssue> {
  if (raw === null) return ok(null);
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, CURSOR_KEYS, path);
  if (!k.ok) return k;

  const createdAt = canonicalizeTimestamp(raw.createdAt, [...path, "createdAt"]);
  if (!createdAt.ok) return createdAt;
  const cursorId = decodeId(raw.id, [...path, "id"]);
  if (!cursorId.ok) return cursorId;

  return ok({ createdAt: createdAt.value, id: cursorId.value });
}

/** Event ids are PostgreSQL bigints; JSON delivers them as numbers. */
function eventCursorId(raw: unknown, path: Path): ValidationResult<string, WireIssue> {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 1) return fail(path);
  return ok(String(raw));
}

function decodeReadWatermark(
  raw: unknown,
  path: Path,
): ValidationResult<ConversationReadWatermark | null, WireIssue> {
  if (raw === null) return ok(null);
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, READ_WATERMARK_KEYS, path);
  if (!k.ok) return k;

  const lastReadAt = canonicalizeTimestamp(raw.lastReadAt, [...path, "lastReadAt"]);
  if (!lastReadAt.ok) return lastReadAt;
  const lastReadMessageId = id(raw.lastReadMessageId, [...path, "lastReadMessageId"]);
  if (!lastReadMessageId.ok) return lastReadMessageId;

  return ok({ lastReadAt: lastReadAt.value, lastReadMessageId: lastReadMessageId.value });
}

export function decodeConversationPage<M>(
  raw: unknown,
  path: Path,
  decodeMessage: (message: unknown, messagePath: Path) => ValidationResult<M, WireIssue>,
): ValidationResult<Omit<LedgerConversation, "messages"> & { messages: M[] }, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, CONVERSATION_KEYS, path);
  if (!k.ok) return k;

  const messages = arrayOf(raw.messages, [...path, "messages"], decodeMessage);
  if (!messages.ok) return messages;
  const messageCursor = decodePageCursor(raw.messageCursor, [...path, "messageCursor"], id);
  if (!messageCursor.ok) return messageCursor;
  const messagesComplete = bool(raw.messagesComplete, [...path, "messagesComplete"]);
  if (!messagesComplete.ok) return messagesComplete;

  const events = decodeLedgerEvents(raw.events, [...path, "events"]);
  if (!events.ok) return events;
  const eventCursor = decodePageCursor(raw.eventCursor, [...path, "eventCursor"], eventCursorId);
  if (!eventCursor.ok) return eventCursor;
  const eventsComplete = bool(raw.eventsComplete, [...path, "eventsComplete"]);
  if (!eventsComplete.ok) return eventsComplete;

  const readWatermark = decodeReadWatermark(raw.readWatermark, [...path, "readWatermark"]);
  if (!readWatermark.ok) return readWatermark;

  return ok({
    messages: messages.value,
    messageCursor: messageCursor.value,
    messagesComplete: messagesComplete.value,
    events: events.value,
    eventCursor: eventCursor.value,
    eventsComplete: eventsComplete.value,
    readWatermark: readWatermark.value,
  });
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
