import { fromPgBytea } from "@/lib/e2ee/bytes";
import type { ValidationResult } from "@/lib/expense-money";
import { decodeMutationAck } from "@/lib/ledger/decode";
import { fail, ok, type Path } from "@/lib/wire";
import {
  arrayOf,
  bool,
  decodeUserProfile,
  exactKeys,
  id,
  int,
  isRecord,
  nullableId,
  nullablePgBytea,
  nullableStr,
  oneOf,
  pgBytea,
  str,
} from "@/lib/ledger/decode-expense";
import type { AssignmentRoomStatus } from "@/types/assignment-room";
import type { MutationAck, UserProfile, WireIssue } from "@/types/ledger";

export type SealedGroupTarget = { kind: "existing"; groupId: string } | { kind: "new" };

export type SealedParticipantRef =
  | { participantId: string; kind: "user"; id: string }
  | { participantId: string; kind: "guest"; id: string | null };

export interface SealedRoomItem {
  id: string;
  ordinal: number;
  revision: number;
  quantityMilliunits: number;
  ct: Uint8Array;
}

export interface SealedRoomParticipant {
  id: string;
  ordinal: number;
  isGuest: boolean;
  removed: boolean;
  erased: boolean;
  personCt: Uint8Array | null;
}

export interface SealedRoomClaim {
  itemId: string;
  participantId: string;
  ticks: number;
}

export interface SealedRoomSnapshot {
  id: string;
  revision: number;
  status: AssignmentRoomStatus;
  headerCt: Uint8Array;
  summaryCt: Uint8Array;
  selfParticipantId: string;
  items: SealedRoomItem[];
  participants: SealedRoomParticipant[];
  claims: SealedRoomClaim[];
  topic: string | null;
}

export type SealedRoomView =
  | { role: "participant"; room: SealedRoomSnapshot }
  | {
      role: "host";
      room: SealedRoomSnapshot;
      groupTarget: SealedGroupTarget;
      participantRefs: SealedParticipantRef[];
    };

export interface SealedRoomClaimer {
  participantId: string;
  userId: string | null;
  personCt: Uint8Array | null;
}

export interface SealedRoomSummary {
  id: string;
  groupId: string | null;
  status: AssignmentRoomStatus;
  revision: number;
  headerCt: Uint8Array;
  summaryCt: Uint8Array;
  itemCount: number;
  ownedItemCount: number;
  claimers: SealedRoomClaimer[];
  host: UserProfile;
  createdAt: string;
  expenseId: string | null;
}

export interface FinalizeSealedRoomResult {
  room: SealedRoomView;
  ack: MutationAck;
}

const ROOM_STATUSES: readonly AssignmentRoomStatus[] = ["open", "closed", "finalized", "cancelled"];
const PARTICIPANT_VIEW_KEYS = ["role", "room"] as const;
const HOST_VIEW_KEYS = ["role", "room", "groupTarget", "participantRefs"] as const;
const SNAPSHOT_KEYS = [
  "id",
  "revision",
  "status",
  "headerCt",
  "summaryCt",
  "selfParticipantId",
  "items",
  "participants",
  "claims",
  "topic",
] as const;
const ITEM_KEYS = ["id", "ordinal", "revision", "quantityMilliunits", "ct"] as const;
const PARTICIPANT_KEYS = ["id", "ordinal", "isGuest", "removed", "erased", "personCt"] as const;
const CLAIM_KEYS = ["itemId", "participantId", "ticks"] as const;
const PARTICIPANT_REF_KEYS = ["participantId", "kind", "id"] as const;
const CLAIMER_KEYS = ["participantId", "userId", "personCt"] as const;
const SUMMARY_KEYS = [
  "id",
  "groupId",
  "status",
  "revision",
  "headerCt",
  "summaryCt",
  "itemCount",
  "ownedItemCount",
  "claimers",
  "host",
  "createdAt",
  "expenseId",
] as const;
const FINALIZE_KEYS = ["room", "ack"] as const;

function decodeRoomItem(raw: unknown, path: Path): ValidationResult<SealedRoomItem, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ITEM_KEYS, path);
  if (!keys.ok) return keys;
  const itemId = id(raw.id, [...path, "id"]);
  if (!itemId.ok) return itemId;
  const ordinal = int(raw.ordinal, [...path, "ordinal"]);
  if (!ordinal.ok) return ordinal;
  const revision = int(raw.revision, [...path, "revision"]);
  if (!revision.ok) return revision;
  const quantityMilliunits = int(raw.quantityMilliunits, [...path, "quantityMilliunits"]);
  if (!quantityMilliunits.ok) return quantityMilliunits;
  const ct = pgBytea(raw.ct, [...path, "ct"]);
  if (!ct.ok) return ct;
  return ok<SealedRoomItem>({
    id: itemId.value,
    ordinal: ordinal.value,
    revision: revision.value,
    quantityMilliunits: quantityMilliunits.value,
    ct: fromPgBytea(ct.value),
  });
}

function decodeRoomParticipant(
  raw: unknown,
  path: Path,
): ValidationResult<SealedRoomParticipant, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, PARTICIPANT_KEYS, path);
  if (!keys.ok) return keys;
  const slotId = id(raw.id, [...path, "id"]);
  if (!slotId.ok) return slotId;
  const ordinal = int(raw.ordinal, [...path, "ordinal"]);
  if (!ordinal.ok) return ordinal;
  const isGuest = bool(raw.isGuest, [...path, "isGuest"]);
  if (!isGuest.ok) return isGuest;
  const removed = bool(raw.removed, [...path, "removed"]);
  if (!removed.ok) return removed;
  const erased = bool(raw.erased, [...path, "erased"]);
  if (!erased.ok) return erased;
  const personCt = nullablePgBytea(raw.personCt, [...path, "personCt"]);
  if (!personCt.ok) return personCt;
  if (erased.value !== (personCt.value === null)) return fail([...path, "erased"]);
  return ok<SealedRoomParticipant>({
    id: slotId.value,
    ordinal: ordinal.value,
    isGuest: isGuest.value,
    removed: removed.value,
    erased: erased.value,
    personCt: personCt.value === null ? null : fromPgBytea(personCt.value),
  });
}

function decodeRoomClaim(raw: unknown, path: Path): ValidationResult<SealedRoomClaim, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, CLAIM_KEYS, path);
  if (!keys.ok) return keys;
  const itemId = id(raw.itemId, [...path, "itemId"]);
  if (!itemId.ok) return itemId;
  const participantId = id(raw.participantId, [...path, "participantId"]);
  if (!participantId.ok) return participantId;
  const ticks = int(raw.ticks, [...path, "ticks"]);
  if (!ticks.ok) return ticks;
  return ok<SealedRoomClaim>({
    itemId: itemId.value,
    participantId: participantId.value,
    ticks: ticks.value,
  });
}

function decodeRoomSnapshot(raw: unknown, path: Path): ValidationResult<SealedRoomSnapshot, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, SNAPSHOT_KEYS, path);
  if (!keys.ok) return keys;
  const roomId = id(raw.id, [...path, "id"]);
  if (!roomId.ok) return roomId;
  const revision = int(raw.revision, [...path, "revision"]);
  if (!revision.ok) return revision;
  const status = oneOf(raw.status, ROOM_STATUSES, [...path, "status"]);
  if (!status.ok) return status;
  const headerCt = pgBytea(raw.headerCt, [...path, "headerCt"]);
  if (!headerCt.ok) return headerCt;
  const summaryCt = pgBytea(raw.summaryCt, [...path, "summaryCt"]);
  if (!summaryCt.ok) return summaryCt;
  const selfParticipantId = id(raw.selfParticipantId, [...path, "selfParticipantId"]);
  if (!selfParticipantId.ok) return selfParticipantId;
  const items = arrayOf(raw.items, [...path, "items"], decodeRoomItem);
  if (!items.ok) return items;
  const participants = arrayOf(raw.participants, [...path, "participants"], decodeRoomParticipant);
  if (!participants.ok) return participants;
  const claims = arrayOf(raw.claims, [...path, "claims"], decodeRoomClaim);
  if (!claims.ok) return claims;
  const topic = nullableStr(raw.topic, [...path, "topic"]);
  if (!topic.ok) return topic;
  return ok<SealedRoomSnapshot>({
    id: roomId.value,
    revision: revision.value,
    status: status.value,
    headerCt: fromPgBytea(headerCt.value),
    summaryCt: fromPgBytea(summaryCt.value),
    selfParticipantId: selfParticipantId.value,
    items: items.value,
    participants: participants.value,
    claims: claims.value,
    topic: topic.value,
  });
}

function decodeGroupTarget(raw: unknown, path: Path): ValidationResult<SealedGroupTarget, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const kind = oneOf(raw.kind, ["existing", "new"] as const, [...path, "kind"]);
  if (!kind.ok) return kind;
  const keys = exactKeys(raw, kind.value === "new" ? ["kind"] : ["kind", "groupId"], path);
  if (!keys.ok) return keys;
  if (kind.value === "new") return ok<SealedGroupTarget>({ kind: "new" });
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  return ok<SealedGroupTarget>({ kind: "existing", groupId: groupId.value });
}

function decodeParticipantRef(
  raw: unknown,
  path: Path,
): ValidationResult<SealedParticipantRef, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, PARTICIPANT_REF_KEYS, path);
  if (!keys.ok) return keys;
  const participantId = id(raw.participantId, [...path, "participantId"]);
  if (!participantId.ok) return participantId;
  const kind = oneOf(raw.kind, ["user", "guest"] as const, [...path, "kind"]);
  if (!kind.ok) return kind;
  if (kind.value === "user") {
    const userId = id(raw.id, [...path, "id"]);
    if (!userId.ok) return userId;
    return ok<SealedParticipantRef>({
      participantId: participantId.value,
      kind: "user",
      id: userId.value,
    });
  }
  const guestId = nullableId(raw.id, [...path, "id"]);
  if (!guestId.ok) return guestId;
  return ok<SealedParticipantRef>({
    participantId: participantId.value,
    kind: "guest",
    id: guestId.value,
  });
}

export function decodeSealedRoomView(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedRoomView, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const role = oneOf(raw.role, ["participant", "host"] as const, [...path, "role"]);
  if (!role.ok) return role;
  const keys = exactKeys(raw, role.value === "host" ? HOST_VIEW_KEYS : PARTICIPANT_VIEW_KEYS, path);
  if (!keys.ok) return keys;
  const room = decodeRoomSnapshot(raw.room, [...path, "room"]);
  if (!room.ok) return room;
  if (role.value === "participant") {
    return ok<SealedRoomView>({ role: "participant", room: room.value });
  }
  const groupTarget = decodeGroupTarget(raw.groupTarget, [...path, "groupTarget"]);
  if (!groupTarget.ok) return groupTarget;
  const participantRefs = arrayOf(
    raw.participantRefs,
    [...path, "participantRefs"],
    decodeParticipantRef,
  );
  if (!participantRefs.ok) return participantRefs;
  return ok<SealedRoomView>({
    role: "host",
    room: room.value,
    groupTarget: groupTarget.value,
    participantRefs: participantRefs.value,
  });
}

function decodeClaimer(raw: unknown, path: Path): ValidationResult<SealedRoomClaimer, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, CLAIMER_KEYS, path);
  if (!keys.ok) return keys;
  const participantId = id(raw.participantId, [...path, "participantId"]);
  if (!participantId.ok) return participantId;
  const userId = nullableId(raw.userId, [...path, "userId"]);
  if (!userId.ok) return userId;
  const personCt = nullablePgBytea(raw.personCt, [...path, "personCt"]);
  if (!personCt.ok) return personCt;
  return ok<SealedRoomClaimer>({
    participantId: participantId.value,
    userId: userId.value,
    personCt: personCt.value === null ? null : fromPgBytea(personCt.value),
  });
}

export function decodeSealedRoomSummary(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedRoomSummary, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, SUMMARY_KEYS, path);
  if (!keys.ok) return keys;
  const roomId = id(raw.id, [...path, "id"]);
  if (!roomId.ok) return roomId;
  const groupId = nullableId(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const status = oneOf(raw.status, ROOM_STATUSES, [...path, "status"]);
  if (!status.ok) return status;
  const revision = int(raw.revision, [...path, "revision"]);
  if (!revision.ok) return revision;
  const headerCt = pgBytea(raw.headerCt, [...path, "headerCt"]);
  if (!headerCt.ok) return headerCt;
  const summaryCt = pgBytea(raw.summaryCt, [...path, "summaryCt"]);
  if (!summaryCt.ok) return summaryCt;
  const itemCount = int(raw.itemCount, [...path, "itemCount"]);
  if (!itemCount.ok) return itemCount;
  const ownedItemCount = int(raw.ownedItemCount, [...path, "ownedItemCount"]);
  if (!ownedItemCount.ok) return ownedItemCount;
  const claimers = arrayOf(raw.claimers, [...path, "claimers"], decodeClaimer);
  if (!claimers.ok) return claimers;
  const host = decodeUserProfile(raw.host, [...path, "host"]);
  if (!host.ok) return host;
  const createdAt = str(raw.createdAt, [...path, "createdAt"]);
  if (!createdAt.ok) return createdAt;
  const expenseId = nullableId(raw.expenseId, [...path, "expenseId"]);
  if (!expenseId.ok) return expenseId;
  return ok<SealedRoomSummary>({
    id: roomId.value,
    groupId: groupId.value,
    status: status.value,
    revision: revision.value,
    headerCt: fromPgBytea(headerCt.value),
    summaryCt: fromPgBytea(summaryCt.value),
    itemCount: itemCount.value,
    ownedItemCount: ownedItemCount.value,
    claimers: claimers.value,
    host: host.value,
    createdAt: createdAt.value,
    expenseId: expenseId.value,
  });
}

export function decodeFinalizeSealedRoomResult(
  raw: unknown,
  path: Path = [],
): ValidationResult<FinalizeSealedRoomResult, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, FINALIZE_KEYS, path);
  if (!keys.ok) return keys;
  const room = decodeSealedRoomView(raw.room, [...path, "room"]);
  if (!room.ok) return room;
  const ack = decodeMutationAck(raw.ack, [...path, "ack"]);
  if (!ack.ok) return ack;
  return ok<FinalizeSealedRoomResult>({ room: room.value, ack: ack.value });
}
