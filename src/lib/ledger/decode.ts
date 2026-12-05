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
  KeyedOnboardingAck,
  LedgerClaimCapability,
  LedgerConversation,
  LedgerEvent,
  LedgerPosition,
  LedgerRoomKey,
  GroupPixCiphertext,
  Me,
  MemberStatus,
  MutationAck,
  NotificationCategory,
  MyPixCiphertext,
  RevokedLedgerClaim,
  WireIssue,
} from "@/types/ledger";
import {
  arrayOf,
  bool,
  decodeUserProfile,
  exactKeys,
  fail,
  id,
  int,
  isRecord,
  nullableId,
  nullableInt,
  nullablePgBytea,
  nullableStr,
  ok,
  oneOf,
  pgBytea,
  str,
} from "./decode-expense";
import type { Path } from "./decode-expense";
import { decodeSealedRoomSummary } from "./decode-sealed-room";
import { decodeInviteProfileWire } from "./decode-group-profile";
import type { AssignmentRoomAccess } from "@/types/assignment-room";
import type { BalanceRow, ChatMessage, ChatLastMessage, Conversation, ChargePage, ExpensePage, Group, GroupGuest, GuestClaimResolution, GuestClaimStatus, ParticipantKind, PixKeyType, Settlement, SettlementStatus, Transfer, UserProfile, VendorCharge, VendorChargeStatus, WireBootstrap, WireGroupSnapshot } from "@/types/ledger";
import { decodeExpenseSummaries, decodeExpenseSummary } from "./decode-expense";
import { decodeAssignmentRoomSummary } from "./decode-assignment-room";

export type { Path };
export type { WireIssue };

export {
  decodeExpenseDetail,
  decodeExpensePayload,
  decodeGuestParticipant,
  decodeUserProfile,
  decodeUserProfileOrNull,
} from "./decode-expense";

const NOTIFICATION_CATEGORIES: readonly NotificationCategory[] = [
  "expenses",
  "settlements",
  "nudges",
  "groups",
  "messages",
];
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

const ME_KEYS = [
  "id",
  "handle",
  "name",
  "avatarUrl",
  "email",
  "pixKeyType",
  "pixKeyHint",
  "onboarded",
  "notificationPreferences",
] as const;

// Responses from servers that predate isBot omit it; it defaults to false.
const ME_OPTIONAL_KEYS = ["isBot"] as const;

export function decodeMe(
  raw: unknown,
  path: Path = [],
): ValidationResult<Me, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, ME_KEYS, path, ME_OPTIONAL_KEYS);
  if (!k.ok) return k;

  const uid = id(raw.id, [...path, "id"]);
  if (!uid.ok) return uid;
  const h = str(raw.handle, [...path, "handle"]);
  if (!h.ok) return h;
  const n = str(raw.name, [...path, "name"]);
  if (!n.ok) return n;
  const a = nullableStr(raw.avatarUrl, [...path, "avatarUrl"]);
  if (!a.ok) return a;
  let isBot = false;
  if ("isBot" in raw) {
    const b = bool(raw.isBot, [...path, "isBot"]);
    if (!b.ok) return b;
    isBot = b.value;
  }
  const em = str(raw.email, [...path, "email"]);
  if (!em.ok) return em;

  let pixKeyType: PixKeyType | null = null;
  if (raw.pixKeyType !== null) {
    const pkt = oneOf(raw.pixKeyType, PIX_KEY_TYPES, [...path, "pixKeyType"]);
    if (!pkt.ok) return pkt;
    pixKeyType = pkt.value;
  }

  const pkh = nullableStr(raw.pixKeyHint, [...path, "pixKeyHint"]);
  if (!pkh.ok) return pkh;
  const onb = bool(raw.onboarded, [...path, "onboarded"]);
  if (!onb.ok) return onb;

  if (!isRecord(raw.notificationPreferences)) {
    return fail([...path, "notificationPreferences"]);
  }
  const prefObj = raw.notificationPreferences;
  const prefKeys = Object.keys(prefObj);
  for (let i = 0; i < prefKeys.length; i++) {
    const pk = prefKeys[i];
    if (!NOTIFICATION_CATEGORIES.includes(pk as NotificationCategory)) {
      return fail([...path, "notificationPreferences", pk]);
    }
    if (typeof prefObj[pk] !== "boolean") {
      return fail([...path, "notificationPreferences", pk]);
    }
  }

  return ok({
    id: uid.value,
    handle: h.value,
    name: n.value,
    avatarUrl: a.value,
    isBot,
    email: em.value,
    pixKeyType,
    pixKeyHint: pkh.value,
    onboarded: onb.value,
    notificationPreferences: prefObj as Me["notificationPreferences"],
  });
}

const GROUP_KEYS = [
  "id",
  "kind",
  "creatorId",
  "dmUserA",
  "dmUserB",
  "ledgerVersion",
  "createdAt",
] as const;

export function decodeGroup(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupWire, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, GROUP_KEYS, path);
  if (!k.ok) return k;

  const gid = id(raw.id, [...path, "id"]);
  if (!gid.ok) return gid;
  const kind = oneOf(raw.kind, GROUP_KINDS, [...path, "kind"]);
  if (!kind.ok) return kind;
  const cid = id(raw.creatorId, [...path, "creatorId"]);
  if (!cid.ok) return cid;
  const dmA = nullableId(raw.dmUserA, [...path, "dmUserA"]);
  if (!dmA.ok) return dmA;
  const dmB = nullableId(raw.dmUserB, [...path, "dmUserB"]);
  if (!dmB.ok) return dmB;
  const lv = int(raw.ledgerVersion, [...path, "ledgerVersion"]);
  if (!lv.ok) return lv;
  const ca = str(raw.createdAt, [...path, "createdAt"]);
  if (!ca.ok) return ca;

  return ok({
    id: gid.value,
    kind: kind.value,
    creatorId: cid.value,
    dmUserA: dmA.value,
    dmUserB: dmB.value,
    ledgerVersion: lv.value,
    createdAt: ca.value,
  });
}

const GROUP_MEMBER_KEYS = [
  "groupId",
  "userId",
  "status",
  "invitedBy",
  "acceptedAt",
  "user",
] as const;


export function decodeGroupMember(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupMember, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, GROUP_MEMBER_KEYS, path);
  if (!k.ok) return k;

  const gid = id(raw.groupId, [...path, "groupId"]);
  if (!gid.ok) return gid;
  const uid = id(raw.userId, [...path, "userId"]);
  if (!uid.ok) return uid;
  const status = oneOf(raw.status, MEMBER_STATUSES, [...path, "status"]);
  if (!status.ok) return status;
  const ib = nullableId(raw.invitedBy, [...path, "invitedBy"]);
  if (!ib.ok) return ib;
  const aa = nullableStr(raw.acceptedAt, [...path, "acceptedAt"]);
  if (!aa.ok) return aa;
  const user = decodeUserProfile(raw.user, [...path, "user"]);
  if (!user.ok) return user;

  return ok({
    groupId: gid.value,
    userId: uid.value,
    status: status.value,
    invitedBy: ib.value,
    acceptedAt: aa.value,
    user: user.value,
  });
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

const MUTATION_ACK_REQUIRED_KEYS = ["groupId", "ledgerVersion", "eventId"] as const;
const MUTATION_ACK_ALL_KEYS = [
  "groupId",
  "ledgerVersion",
  "eventId",
  "expenseId",
  "versionNo",
  "settlementId",
  "created",
] as const;

export function decodeMutationAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<MutationAck, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  for (let i = 0; i < MUTATION_ACK_REQUIRED_KEYS.length; i++) {
    if (!(MUTATION_ACK_REQUIRED_KEYS[i] in raw)) {
      return fail([...path, MUTATION_ACK_REQUIRED_KEYS[i]]);
    }
  }
  const keys = Object.keys(raw);
  for (let i = 0; i < keys.length; i++) {
    if (!MUTATION_ACK_ALL_KEYS.includes(keys[i] as (typeof MUTATION_ACK_ALL_KEYS)[number])) {
      return fail([...path, keys[i]]);
    }
  }

  const gid = id(raw.groupId, [...path, "groupId"]);
  if (!gid.ok) return gid;
  const lv = int(raw.ledgerVersion, [...path, "ledgerVersion"]);
  if (!lv.ok) return lv;
  const eid = nullableInt(raw.eventId, [...path, "eventId"]);
  if (!eid.ok) return eid;

  const result: MutationAck = {
    groupId: gid.value,
    ledgerVersion: lv.value,
    eventId: eid.value,
  };

  if ("expenseId" in raw && raw.expenseId !== undefined) {
    const expId = id(raw.expenseId, [...path, "expenseId"]);
    if (!expId.ok) return expId;
    result.expenseId = expId.value;
  }
  if ("versionNo" in raw && raw.versionNo !== undefined) {
    const vn = int(raw.versionNo, [...path, "versionNo"]);
    if (!vn.ok) return vn;
    result.versionNo = vn.value;
  }
  if ("settlementId" in raw && raw.settlementId !== undefined) {
    const sid = id(raw.settlementId, [...path, "settlementId"]);
    if (!sid.ok) return sid;
    result.settlementId = sid.value;
  }
  if ("created" in raw && raw.created !== undefined) {
    const cr = bool(raw.created, [...path, "created"]);
    if (!cr.ok) return cr;
    result.created = cr.value;
  }

  return ok(result);
}

const INVITE_LINK_KEYS = ["groupId", "token", "expiresAt", "maxUses"] as const;

export function decodeInviteLink(
  raw: unknown,
  path: Path = [],
): ValidationResult<InviteLink, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, INVITE_LINK_KEYS, path);
  if (!k.ok) return k;

  const gid = id(raw.groupId, [...path, "groupId"]);
  if (!gid.ok) return gid;
  const token = id(raw.token, [...path, "token"]);
  if (!token.ok) return token;
  const exp = nullableStr(raw.expiresAt, [...path, "expiresAt"]);
  if (!exp.ok) return exp;
  const mu = nullableInt(raw.maxUses, [...path, "maxUses"]);
  if (!mu.ok) return mu;

  return ok({
    groupId: gid.value,
    token: token.value,
    expiresAt: exp.value,
    maxUses: mu.value,
  });
}

const INVITE_PREVIEW_KEYS = [
  "memberCount",
  "creatorName",
  "valid",
  "groupId",
  "currentEpoch",
  "sealedKeyring",
  "profilePreview",
] as const;

export function decodeInvitePreview(
  raw: unknown,
  path: Path = [],
): ValidationResult<InvitePreview, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, INVITE_PREVIEW_KEYS, path);
  if (!k.ok) return k;

  const mc = nullableInt(raw.memberCount, [...path, "memberCount"]);
  if (!mc.ok) return mc;
  const cn = nullableStr(raw.creatorName, [...path, "creatorName"]);
  if (!cn.ok) return cn;
  const v = bool(raw.valid, [...path, "valid"]);
  if (!v.ok) return v;
  const gid = nullableId(raw.groupId, [...path, "groupId"]);
  if (!gid.ok) return gid;
  const epoch = nullableInt(raw.currentEpoch, [...path, "currentEpoch"]);
  if (!epoch.ok) return epoch;
  if (epoch.value !== null && epoch.value < 1) return fail([...path, "currentEpoch"]);
  const sealed = nullablePgBytea(raw.sealedKeyring, [...path, "sealedKeyring"]);
  if (!sealed.ok) return sealed;
  const profilePreview = decodeInviteProfileWire(raw.profilePreview, [...path, "profilePreview"]);
  if (!profilePreview.ok) return profilePreview;

  return ok({
    memberCount: mc.value,
    creatorName: cn.value,
    valid: v.value,
    groupId: gid.value,
    currentEpoch: epoch.value,
    sealedKeyring: sealed.value,
    profilePreview: profilePreview.value,
  });
}

const LEDGER_CLAIM_TERMINAL_KEYS = ["status"] as const;
const LEDGER_CLAIM_READY_KEYS = [
  "status", "guestId", "versionNo", "groupId", "currentEpoch", "sealedKeyring", "sealedPreview",
] as const;

export function decodeLedgerClaimCapability(
  raw: unknown,
  path: Path = [],
): ValidationResult<LedgerClaimCapability, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  if (raw.status === "not_found" || raw.status === "already_claimed") {
    const keys = exactKeys(raw, LEDGER_CLAIM_TERMINAL_KEYS, path);
    return keys.ok ? ok({ status: raw.status }) : keys;
  }
  if (raw.status !== "ready") return fail([...path, "status"]);
  const keys = exactKeys(raw, LEDGER_CLAIM_READY_KEYS, path);
  if (!keys.ok) return keys;

  const guestId = id(raw.guestId, [...path, "guestId"]);
  if (!guestId.ok) return guestId;
  const versionNo = int(raw.versionNo, [...path, "versionNo"]);
  if (!versionNo.ok) return versionNo;
  if (versionNo.value < 1) return fail([...path, "versionNo"]);
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const currentEpoch = int(raw.currentEpoch, [...path, "currentEpoch"]);
  if (!currentEpoch.ok) return currentEpoch;
  if (currentEpoch.value < 1) return fail([...path, "currentEpoch"]);
  const sealedKeyring = pgBytea(raw.sealedKeyring, [...path, "sealedKeyring"]);
  if (!sealedKeyring.ok) return sealedKeyring;
  const sealedPreview = pgBytea(raw.sealedPreview, [...path, "sealedPreview"]);
  if (!sealedPreview.ok) return sealedPreview;

  return ok({
    status: "ready",
    guestId: guestId.value,
    versionNo: versionNo.value,
    groupId: groupId.value,
    currentEpoch: currentEpoch.value,
    sealedKeyring: sealedKeyring.value,
    sealedPreview: sealedPreview.value,
  });
}

const ISSUED_LEDGER_CLAIM_KEYS = ["token", "expiresAt"] as const;

export function decodeIssuedLedgerClaim(
  raw: unknown,
  path: Path = [],
): ValidationResult<IssuedLedgerClaim, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ISSUED_LEDGER_CLAIM_KEYS, path);
  if (!keys.ok) return keys;
  const token = str(raw.token, [...path, "token"]);
  if (!token.ok) return token;
  if (!/^gst1_[A-Za-z0-9_-]{43}$/.test(token.value)) return fail([...path, "token"]);
  const expiresAt = str(raw.expiresAt, [...path, "expiresAt"]);
  if (!expiresAt.ok) return expiresAt;
  if (!Number.isFinite(Date.parse(expiresAt.value))) return fail([...path, "expiresAt"]);
  return ok({ token: token.value, expiresAt: expiresAt.value });
}

export function decodeRevokedLedgerClaim(
  raw: unknown,
  path: Path = [],
): ValidationResult<RevokedLedgerClaim, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["guestId"], path);
  if (!keys.ok) return keys;
  const guestId = id(raw.guestId, [...path, "guestId"]);
  return guestId.ok ? ok({ guestId: guestId.value }) : guestId;
}

const LEDGER_ROOM_KEY_OWNER_KEYS = ["kind", "ct"] as const;
const LEDGER_ROOM_KEY_GROUP_KEYS = ["kind", "groupId", "epoch", "ct"] as const;

export function decodeLedgerRoomKey(
  raw: unknown,
  path: Path = [],
): ValidationResult<LedgerRoomKey, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  if (raw.kind === "owner") {
    const keys = exactKeys(raw, LEDGER_ROOM_KEY_OWNER_KEYS, path);
    if (!keys.ok) return keys;
    const ct = pgBytea(raw.ct, [...path, "ct"]);
    return ct.ok ? ok({ kind: "owner", ct: ct.value }) : ct;
  }
  if (raw.kind !== "group") return fail([...path, "kind"]);
  const keys = exactKeys(raw, LEDGER_ROOM_KEY_GROUP_KEYS, path);
  if (!keys.ok) return keys;
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const epoch = int(raw.epoch, [...path, "epoch"]);
  if (!epoch.ok) return epoch;
  if (epoch.value < 1) return fail([...path, "epoch"]);
  const ct = pgBytea(raw.ct, [...path, "ct"]);
  return ct.ok ? ok({ kind: "group", groupId: groupId.value, epoch: epoch.value, ct: ct.value }) : ct;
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

const MY_PIX_KEYS = ["ct"] as const;

export function decodeMyPix(
  raw: unknown,
  path: Path = [],
): ValidationResult<MyPixCiphertext, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, MY_PIX_KEYS, path);
  if (!keys.ok) return keys;
  const ct = nullablePgBytea(raw.ct, [...path, "ct"]);
  return ct.ok ? ok({ ct: ct.value }) : ct;
}

const GROUP_PIX_KEYS = ["ct", "epoch"] as const;

export function decodeGroupPix(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupPixCiphertext | null, WireIssue> {
  if (raw === null) return ok(null);
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, GROUP_PIX_KEYS, path);
  if (!keys.ok) return keys;
  const epoch = int(raw.epoch, [...path, "epoch"]);
  if (!epoch.ok) return epoch;
  if (epoch.value < 1) return fail([...path, "epoch"]);
  const ct = pgBytea(raw.ct, [...path, "ct"]);
  if (!ct.ok) return ct;
  return ok({ epoch: epoch.value, ct: ct.value });
}

const KEYED_ONBOARDING_KEYS = ["kind"] as const;

export function decodeKeyedOnboardingAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<KeyedOnboardingAck, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, KEYED_ONBOARDING_KEYS, path);
  if (!keys.ok) return keys;
  const kind = str(raw.kind, [...path, "kind"]);
  if (!kind.ok) return kind;
  if (kind.value !== "completed" && kind.value !== "already_completed") return fail([...path, "kind"]);
  return ok({ kind: kind.value });
}

const PIX_KEY_TYPES: readonly PixKeyType[] = ["cpf", "email", "phone", "random"];
const PARTICIPANT_KINDS: readonly ParticipantKind[] = ["user", "guest"];
const SETTLEMENT_STATUSES: readonly SettlementStatus[] = [
  "confirmed",
  "voided",
];
const GUEST_CLAIM_STATUSES: readonly GuestClaimStatus[] = [
  "ready",
  "already_claimed",
  "not_found",
];
const VENDOR_CHARGE_STATUSES: readonly VendorChargeStatus[] = [
  "pending",
  "received",
];

const NAMED_GROUP_KEYS = [
  "id",
  "kind",
  "name",
  "creatorId",
  "dmUserA",
  "dmUserB",
  "ledgerVersion",
  "createdAt",
] as const;

function decodeNamedGroup(
  raw: unknown,
  path: Path = [],
): ValidationResult<Group, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, NAMED_GROUP_KEYS, path);
  if (!k.ok) return k;

  const gid = id(raw.id, [...path, "id"]);
  if (!gid.ok) return gid;
  const kind = oneOf(raw.kind, GROUP_KINDS, [...path, "kind"]);
  if (!kind.ok) return kind;
  const name = str(raw.name, [...path, "name"]);
  if (!name.ok) return name;
  const cid = id(raw.creatorId, [...path, "creatorId"]);
  if (!cid.ok) return cid;
  const dmA = nullableId(raw.dmUserA, [...path, "dmUserA"]);
  if (!dmA.ok) return dmA;
  const dmB = nullableId(raw.dmUserB, [...path, "dmUserB"]);
  if (!dmB.ok) return dmB;
  const lv = int(raw.ledgerVersion, [...path, "ledgerVersion"]);
  if (!lv.ok) return lv;
  const ca = str(raw.createdAt, [...path, "createdAt"]);
  if (!ca.ok) return ca;

  return ok({
    id: gid.value,
    kind: kind.value,
    name: name.value,
    creatorId: cid.value,
    dmUserA: dmA.value,
    dmUserB: dmB.value,
    ledgerVersion: lv.value,
    createdAt: ca.value,
  });
}

const BALANCE_ROW_KEYS = ["kind", "participantId", "netCents"] as const;

function decodeBalanceRow(
  raw: unknown,
  path: Path = [],
): ValidationResult<BalanceRow, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, BALANCE_ROW_KEYS, path);
  if (!k.ok) return k;

  const kind = oneOf(raw.kind, PARTICIPANT_KINDS, [...path, "kind"]);
  if (!kind.ok) return kind;
  const pid = id(raw.participantId, [...path, "participantId"]);
  if (!pid.ok) return pid;
  const net = int(raw.netCents, [...path, "netCents"]);
  if (!net.ok) return net;

  return ok({ kind: kind.value, participantId: pid.value, netCents: net.value });
}

const TRANSFER_KEYS = ["fromKind", "fromId", "toId", "amountCents"] as const;

function decodeTransfer(
  raw: unknown,
  path: Path = [],
): ValidationResult<Transfer, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, TRANSFER_KEYS, path);
  if (!k.ok) return k;

  const kind = oneOf(raw.fromKind, PARTICIPANT_KINDS, [...path, "fromKind"]);
  if (!kind.ok) return kind;
  const from = id(raw.fromId, [...path, "fromId"]);
  if (!from.ok) return from;
  const to = id(raw.toId, [...path, "toId"]);
  if (!to.ok) return to;
  const amount = int(raw.amountCents, [...path, "amountCents"]);
  if (!amount.ok) return amount;

  return ok({
    fromKind: kind.value,
    fromId: from.value,
    toId: to.value,
    amountCents: amount.value,
  });
}

const SETTLEMENT_KEYS = [
  "id",
  "operationId",
  "groupId",
  "fromUserId",
  "toUserId",
  "amountCents",
  "status",
  "createdBy",
  "createdAt",
  "confirmedAt",
  "voidedAt",
  "voidedBy",
] as const;

export function decodeSettlement(
  raw: unknown,
  path: Path = [],
): ValidationResult<Settlement, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, SETTLEMENT_KEYS, path);
  if (!k.ok) return k;

  const sid = id(raw.id, [...path, "id"]);
  if (!sid.ok) return sid;
  const opId = id(raw.operationId, [...path, "operationId"]);
  if (!opId.ok) return opId;
  const gid = id(raw.groupId, [...path, "groupId"]);
  if (!gid.ok) return gid;
  const from = id(raw.fromUserId, [...path, "fromUserId"]);
  if (!from.ok) return from;
  const to = id(raw.toUserId, [...path, "toUserId"]);
  if (!to.ok) return to;
  const amt = int(raw.amountCents, [...path, "amountCents"]);
  if (!amt.ok) return amt;
  const status = oneOf(raw.status, SETTLEMENT_STATUSES, [...path, "status"]);
  if (!status.ok) return status;
  const cb = id(raw.createdBy, [...path, "createdBy"]);
  if (!cb.ok) return cb;
  const ca = str(raw.createdAt, [...path, "createdAt"]);
  if (!ca.ok) return ca;
  const cfa = nullableStr(raw.confirmedAt, [...path, "confirmedAt"]);
  if (!cfa.ok) return cfa;
  const va = nullableStr(raw.voidedAt, [...path, "voidedAt"]);
  if (!va.ok) return va;
  const vb = nullableId(raw.voidedBy, [...path, "voidedBy"]);
  if (!vb.ok) return vb;

  return ok({
    id: sid.value,
    operationId: opId.value,
    groupId: gid.value,
    fromUserId: from.value,
    toUserId: to.value,
    amountCents: amt.value,
    status: status.value,
    createdBy: cb.value,
    createdAt: ca.value,
    confirmedAt: cfa.value,
    voidedAt: va.value,
    voidedBy: vb.value,
  });
}

const GROUP_EVENT_KEYS = [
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
  "expenseTitle",
] as const;

export function decodeGroupEvent(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupEvent, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, GROUP_EVENT_KEYS, path, GROUP_EVENT_OPTIONAL_KEYS);
  if (!k.ok) return k;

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

  const expTitle = nullableStr(raw.expenseTitle, [...path, "expenseTitle"]);
  if (!expTitle.ok) return expTitle;

  const event: GroupEvent = {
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
    expenseTitle: expTitle.value,
  };
  let decoded = event;
  if (raw.assignmentRoom === null) {
    decoded = { ...decoded, assignmentRoom: null };
  } else if (raw.assignmentRoom !== undefined) {
    const room = decodeAssignmentRoomSummary(raw.assignmentRoom, [...path, "assignmentRoom"]);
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

export function decodeGroupEvents(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupEvent[], WireIssue> {
  return arrayOf(raw, path, decodeGroupEvent);
}

const CHAT_MESSAGE_KEYS = [
  "id",
  "clientId",
  "groupId",
  "senderId",
  "content",
  "createdAt",
] as const;
const CHAT_MESSAGE_OPTIONAL_KEYS = ["erased", "sender"] as const;

function decodeChatSender(
  raw: Record<string, unknown>,
  path: Path,
): ValidationResult<UserProfile | null, WireIssue> {
  if (!("sender" in raw)) return ok(null);
  if (raw.sender === null) return ok(null);
  const sender = decodeUserProfile(raw.sender, path);
  if (!sender.ok) return sender;
  return ok(sender.value);
}

export function decodeChatMessage(
  raw: unknown,
  path: Path = [],
): ValidationResult<ChatMessage, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, CHAT_MESSAGE_KEYS, path, CHAT_MESSAGE_OPTIONAL_KEYS);
  if (!k.ok) return k;

  const mid = id(raw.id, [...path, "id"]);
  if (!mid.ok) return mid;
  const cid = id(raw.clientId, [...path, "clientId"]);
  if (!cid.ok) return cid;
  const gid = id(raw.groupId, [...path, "groupId"]);
  if (!gid.ok) return gid;
  const sid = id(raw.senderId, [...path, "senderId"]);
  if (!sid.ok) return sid;
  const ca = str(raw.createdAt, [...path, "createdAt"]);
  if (!ca.ok) return ca;
  const sender = decodeChatSender(raw, [...path, "sender"]);
  if (!sender.ok) return sender;

  let erased = false;
  if ("erased" in raw) {
    const e = bool(raw.erased, [...path, "erased"]);
    if (!e.ok) return e;
    erased = e.value;
  }
  if (erased) {
    if (raw.content !== null) return fail([...path, "content"]);
    return ok({
      id: mid.value,
      clientId: cid.value,
      groupId: gid.value,
      senderId: sid.value,
      createdAt: ca.value,
      sender: sender.value,
      erased: true,
      content: null,
    });
  }
  if (typeof raw.content !== "string") return fail([...path, "content"]);
  return ok({
    id: mid.value,
    clientId: cid.value,
    groupId: gid.value,
    senderId: sid.value,
    createdAt: ca.value,
    sender: sender.value,
    erased: false,
    content: raw.content,
  });
}

const CHAT_LAST_MESSAGE_KEYS = ["content", "senderId", "createdAt"] as const;
const CHAT_LAST_MESSAGE_OPTIONAL_KEYS = ["erased", "sender"] as const;

function decodeChatLastMessage(
  raw: unknown,
  path: Path = [],
): ValidationResult<ChatLastMessage, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, CHAT_LAST_MESSAGE_KEYS, path, CHAT_LAST_MESSAGE_OPTIONAL_KEYS);
  if (!k.ok) return k;
  const sid = id(raw.senderId, [...path, "senderId"]);
  if (!sid.ok) return sid;
  const ca = str(raw.createdAt, [...path, "createdAt"]);
  if (!ca.ok) return ca;
  const sender = decodeChatSender(raw, [...path, "sender"]);
  if (!sender.ok) return sender;

  let erased = false;
  if ("erased" in raw) {
    const e = bool(raw.erased, [...path, "erased"]);
    if (!e.ok) return e;
    erased = e.value;
  }
  if (erased) {
    if (raw.content !== null) return fail([...path, "content"]);
    return ok({
      senderId: sid.value,
      createdAt: ca.value,
      sender: sender.value,
      erased: true,
      content: null,
    });
  }
  if (typeof raw.content !== "string") return fail([...path, "content"]);
  return ok({
    senderId: sid.value,
    createdAt: ca.value,
    sender: sender.value,
    erased: false,
    content: raw.content,
  });
}

const GROUP_GUEST_KEYS = ["id", "displayName", "expenseId"] as const;

function decodeGroupGuest(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupGuest, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, GROUP_GUEST_KEYS, path);
  if (!k.ok) return k;
  const id = str(raw.id, [...path, "id"]);
  if (!id.ok) return id;
  const displayName = str(raw.displayName, [...path, "displayName"]);
  if (!displayName.ok) return displayName;
  const expenseId = str(raw.expenseId, [...path, "expenseId"]);
  if (!expenseId.ok) return expenseId;
  return ok({ id: id.value, displayName: displayName.value, expenseId: expenseId.value });
}

const GROUP_SNAPSHOT_KEYS = [
  "group",
  "members",
  "balances",
  "guests",
  "settlements",
  "recentExpenses",
  "lastEventId",
  "unreadCount",
  "lastMessage",
  "lastActivityAt",
  "expenseCount",
  "pairwiseEdges",
] as const;
const GROUP_SNAPSHOT_OPTIONAL_KEYS = ["dmCounterparty"] as const;


export function decodeGroupSnapshot(
  raw: unknown,
  path: Path = [],
): ValidationResult<WireGroupSnapshot, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, GROUP_SNAPSHOT_KEYS, path, GROUP_SNAPSHOT_OPTIONAL_KEYS);
  if (!k.ok) return k;
  const group = decodeNamedGroup(raw.group, [...path, "group"]);
  if (!group.ok) return group;
  let dmCounterparty: UserProfile | null = null;
  if ("dmCounterparty" in raw && raw.dmCounterparty !== null) {
    const cpRes = decodeUserProfile(raw.dmCounterparty, [...path, "dmCounterparty"]);
    if (!cpRes.ok) return cpRes;
    dmCounterparty = cpRes.value;
  }
  if (dmCounterparty !== null && group.value.kind !== "dm") {
    return fail([...path, "dmCounterparty"]);
  }
  const members = arrayOf(raw.members, [...path, "members"], decodeGroupMember);
  if (!members.ok) return members;
  const balances = arrayOf(raw.balances, [...path, "balances"], decodeBalanceRow);
  if (!balances.ok) return balances;
  const guests = arrayOf(raw.guests, [...path, "guests"], decodeGroupGuest);
  if (!guests.ok) return guests;
  const settlements = arrayOf(
    raw.settlements,
    [...path, "settlements"],
    decodeSettlement,
  );
  if (!settlements.ok) return settlements;
  const recentExpenses = arrayOf(
    raw.recentExpenses,
    [...path, "recentExpenses"],
    decodeExpenseSummary,
  );
  if (!recentExpenses.ok) return recentExpenses;
  const lastEventId = int(raw.lastEventId, [...path, "lastEventId"]);
  if (!lastEventId.ok) return lastEventId;
  const unreadCount = int(raw.unreadCount, [...path, "unreadCount"]);
  if (!unreadCount.ok) return unreadCount;
  const expenseCount = int(raw.expenseCount, [...path, "expenseCount"]);
  if (!expenseCount.ok) return expenseCount;

  let lastMessage: ChatLastMessage | null = null;
  if (raw.lastMessage !== null) {
    const lmRes = decodeChatLastMessage(raw.lastMessage, [...path, "lastMessage"]);
    if (!lmRes.ok) return lmRes;
    lastMessage = lmRes.value;
  }

  const lastActivityAt = nullableStr(raw.lastActivityAt, [...path, "lastActivityAt"]);
  if (!lastActivityAt.ok) return lastActivityAt;
  const pairwiseEdges = arrayOf(
    raw.pairwiseEdges,
    [...path, "pairwiseEdges"],
    decodeTransfer,
  );
  if (!pairwiseEdges.ok) return pairwiseEdges;

  return ok({
    group: group.value,
    dmCounterparty,
    members: members.value,
    balances: balances.value,
    guests: guests.value,
    settlements: settlements.value,
    recentExpenses: recentExpenses.value,
    lastEventId: lastEventId.value,
    unreadCount: unreadCount.value,
    lastMessage,
    lastActivityAt: lastActivityAt.value,
    expenseCount: expenseCount.value,
    pairwiseEdges: pairwiseEdges.value,
  });
}

const BOOTSTRAP_KEYS = ["me", "groups", "serverTime"] as const;

export function decodeBootstrap(
  raw: unknown,
  path: Path = [],
): ValidationResult<WireBootstrap, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, BOOTSTRAP_KEYS, path);
  if (!k.ok) return k;

  const me = decodeMe(raw.me, [...path, "me"]);
  if (!me.ok) return me;
  const groups = arrayOf(raw.groups, [...path, "groups"], decodeGroupSnapshot);
  if (!groups.ok) return groups;
  const serverTime = str(raw.serverTime, [...path, "serverTime"]);
  if (!serverTime.ok) return serverTime;

  return ok({
    me: me.value,
    groups: groups.value,
    serverTime: serverTime.value,
  });
}

const GUEST_CLAIM_RESOLUTION_KEYS = [
  "guestId",
  "displayName",
  "expenseTitle",
  "groupName",
  "shareCents",
  "status",
] as const;

export function decodeGuestClaimResolution(
  raw: unknown,
  path: Path = [],
): ValidationResult<GuestClaimResolution, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, GUEST_CLAIM_RESOLUTION_KEYS, path);
  if (!k.ok) return k;

  const gid = nullableId(raw.guestId, [...path, "guestId"]);
  if (!gid.ok) return gid;
  const dn = nullableStr(raw.displayName, [...path, "displayName"]);
  if (!dn.ok) return dn;
  const et = nullableStr(raw.expenseTitle, [...path, "expenseTitle"]);
  if (!et.ok) return et;
  const gn = nullableStr(raw.groupName, [...path, "groupName"]);
  if (!gn.ok) return gn;
  const sc = nullableInt(raw.shareCents, [...path, "shareCents"]);
  if (!sc.ok) return sc;
  const status = oneOf(raw.status, GUEST_CLAIM_STATUSES, [...path, "status"]);
  if (!status.ok) return status;

  return ok({
    guestId: gid.value,
    displayName: dn.value,
    expenseTitle: et.value,
    groupName: gn.value,
    shareCents: sc.value,
    status: status.value,
  });
}

const VENDOR_CHARGE_KEYS = [
  "id",
  "userId",
  "amountCents",
  "description",
  "status",
  "createdAt",
  "confirmedAt",
] as const;

export function decodeVendorCharge(
  raw: unknown,
  path: Path = [],
): ValidationResult<VendorCharge, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, VENDOR_CHARGE_KEYS, path);
  if (!k.ok) return k;

  const vid = id(raw.id, [...path, "id"]);
  if (!vid.ok) return vid;
  const uid = id(raw.userId, [...path, "userId"]);
  if (!uid.ok) return uid;
  const amt = int(raw.amountCents, [...path, "amountCents"]);
  if (!amt.ok) return amt;
  const desc = nullableStr(raw.description, [...path, "description"]);
  if (!desc.ok) return desc;
  const status = oneOf(raw.status, VENDOR_CHARGE_STATUSES, [...path, "status"]);
  if (!status.ok) return status;
  const ca = str(raw.createdAt, [...path, "createdAt"]);
  if (!ca.ok) return ca;
  const cfa = nullableStr(raw.confirmedAt, [...path, "confirmedAt"]);
  if (!cfa.ok) return cfa;

  return ok({
    id: vid.value,
    userId: uid.value,
    amountCents: amt.value,
    description: desc.value,
    status: status.value,
    createdAt: ca.value,
    confirmedAt: cfa.value,
  });
}

export function decodeVendorCharges(
  raw: unknown,
  path: Path = [],
): ValidationResult<VendorCharge[], WireIssue> {
  return arrayOf(raw, path, decodeVendorCharge);
}
const EXPENSE_PAGE_KEYS = ["expenses", "nextCursor", "complete", "total"] as const;
const CHARGE_PAGE_KEYS = [
  "charges",
  "nextCursor",
  "complete",
  "total",
  "receivedCount",
  "receivedTodayCents",
] as const;

export function decodeChargePage(
  raw: unknown,
  path: Path = [],
): ValidationResult<ChargePage, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, CHARGE_PAGE_KEYS, path);
  if (!k.ok) return k;

  const charges = decodeVendorCharges(raw.charges, [...path, "charges"]);
  if (!charges.ok) return charges;
  const nextCursor = decodePageCursor(raw.nextCursor, [...path, "nextCursor"], id);
  if (!nextCursor.ok) return nextCursor;
  const complete = bool(raw.complete, [...path, "complete"]);
  if (!complete.ok) return complete;
  const total = int(raw.total, [...path, "total"]);
  if (!total.ok) return total;
  const receivedCount = int(raw.receivedCount, [...path, "receivedCount"]);
  if (!receivedCount.ok) return receivedCount;
  // A day's takings can exceed int4, so this arrives as a bigint and must stay
  // a safe integer rather than being silently truncated.
  const receivedTodayCents = int(raw.receivedTodayCents, [...path, "receivedTodayCents"]);
  if (!receivedTodayCents.ok) return receivedTodayCents;

  return ok({
    charges: charges.value,
    nextCursor: nextCursor.value,
    complete: complete.value,
    total: total.value,
    receivedCount: receivedCount.value,
    receivedTodayCents: receivedTodayCents.value,
  });
}

export function decodeExpensePage(
  raw: unknown,
  path: Path = [],
): ValidationResult<ExpensePage, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, EXPENSE_PAGE_KEYS, path);
  if (!k.ok) return k;

  const expenses = decodeExpenseSummaries(raw.expenses, [...path, "expenses"]);
  if (!expenses.ok) return expenses;
  const nextCursor = decodePageCursor(raw.nextCursor, [...path, "nextCursor"], id);
  if (!nextCursor.ok) return nextCursor;
  const complete = bool(raw.complete, [...path, "complete"]);
  if (!complete.ok) return complete;
  const total = int(raw.total, [...path, "total"]);
  if (!total.ok) return total;

  return ok({
    expenses: expenses.value,
    nextCursor: nextCursor.value,
    complete: complete.value,
    total: total.value,
  });
}

export function decodeConversation(
  raw: unknown,
  path: Path = [],
): ValidationResult<Conversation, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const k = exactKeys(raw, CONVERSATION_KEYS, path);
  if (!k.ok) return k;

  const messages = arrayOf(raw.messages, [...path, "messages"], decodeChatMessage);
  if (!messages.ok) return messages;
  const messageCursor = decodePageCursor(raw.messageCursor, [...path, "messageCursor"], id);
  if (!messageCursor.ok) return messageCursor;
  const messagesComplete = bool(raw.messagesComplete, [...path, "messagesComplete"]);
  if (!messagesComplete.ok) return messagesComplete;

  const events = arrayOf(raw.events, [...path, "events"], decodeGroupEvent);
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
