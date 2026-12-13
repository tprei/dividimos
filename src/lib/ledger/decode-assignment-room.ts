import type { ValidationResult } from "@/lib/expense-money";
import type {
  AssignmentRoomCompletionAction,
  AssignmentRoomLedgerCompletion,
  AssignmentRoomLedgerGuestRedeem,
} from "@/types/assignment-room";
import type { ExpenseDetail, WireIssue } from "@/types/ledger";
import { decodeMutationAck } from "./decode";
import { fail, ok, type Path } from "@/lib/wire";
import {
  arrayOf,
  bool,
  exactKeys,
  id,
  int,
  isRecord,
  nullableId,
  oneOf,
  pgBytea,
} from "./decode-expense";
import { decodeSealedRoomSummary, type SealedRoomSummary } from "./decode-sealed-room";

export interface AssignmentRoomExpenseMetadata {
  id: string;
  hostUserId: string;
}

export interface ExpenseContext {
  detail: ExpenseDetail;
  assignmentRoom: AssignmentRoomExpenseMetadata | null;
}

function decodeAssignmentRoomCompletionAction(
  raw: unknown,
  path: Path,
): ValidationResult<AssignmentRoomCompletionAction, WireIssue> {
  if (!isRecord(raw) || typeof raw.kind !== "string") return fail(path);
  if (raw.kind === "view_expense" || raw.kind === "accept_invitation") {
    const keys = exactKeys(raw, ["kind", "expenseId", "groupId"], path);
    if (!keys.ok) return keys;
    const expenseId = id(raw.expenseId, [...path, "expenseId"]);
    if (!expenseId.ok) return expenseId;
    const groupId = id(raw.groupId, [...path, "groupId"]);
    if (!groupId.ok) return groupId;
    return raw.kind === "view_expense"
      ? ok({ kind: "view_expense", expenseId: expenseId.value, groupId: groupId.value })
      : ok({ kind: "accept_invitation", expenseId: expenseId.value, groupId: groupId.value });
  }
  if (
    raw.kind === "claim_guest" ||
    raw.kind === "sign_in" ||
    raw.kind === "unavailable"
  ) {
    const keys = exactKeys(raw, ["kind"], path);
    if (!keys.ok) return keys;
    return ok({ kind: raw.kind });
  }
  return fail([...path, "kind"]);
}

export type RoomFinalizationParticipant = { roomParticipantId: string; userId: string | null };

export function decodeRoomFinalizationParticipants(
  raw: unknown,
  path: Path = [],
): ValidationResult<RoomFinalizationParticipant[], WireIssue> {
  return arrayOf<RoomFinalizationParticipant>(raw, path, (entry, entryPath) => {
    if (!isRecord(entry)) return fail(entryPath);
    const keys = exactKeys(entry, ["roomParticipantId", "userId"], entryPath);
    if (!keys.ok) return keys;
    const roomParticipantId = id(entry.roomParticipantId, [...entryPath, "roomParticipantId"]);
    if (!roomParticipantId.ok) return roomParticipantId;
    const userId = nullableId(entry.userId, [...entryPath, "userId"]);
    return userId.ok ? ok({ roomParticipantId: roomParticipantId.value, userId: userId.value }) : userId;
  });
}

export function decodeAssignmentRoomLedgerCompletion(
  raw: unknown,
  path: Path = [],
): ValidationResult<AssignmentRoomLedgerCompletion, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["roomId", "versionNo", "lifecycle", "billCt", "action"], path);
  if (!keys.ok) return keys;
  const roomId = id(raw.roomId, [...path, "roomId"]);
  if (!roomId.ok) return roomId;
  const versionNo = int(raw.versionNo, [...path, "versionNo"]);
  if (!versionNo.ok) return versionNo;
  const lifecycle = oneOf(raw.lifecycle, ["active", "deleted"] as const, [...path, "lifecycle"]);
  if (!lifecycle.ok) return lifecycle;
  const billCt = pgBytea(raw.billCt, [...path, "billCt"]);
  if (!billCt.ok) return billCt;
  const action = decodeAssignmentRoomCompletionAction(raw.action, [...path, "action"]);
  if (!action.ok) return action;
  return ok({
    roomId: roomId.value, versionNo: versionNo.value, lifecycle: lifecycle.value,
    billCt: billCt.value, action: action.value,
  });
}

export function decodeAssignmentRoomLedgerGuestRedeem(
  raw: unknown,
  path: Path = [],
): ValidationResult<AssignmentRoomLedgerGuestRedeem, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["ack", "keyring"], path);
  if (!keys.ok) return keys;
  const ack = decodeMutationAck(raw.ack, [...path, "ack"]);
  if (!ack.ok) return ack;
  if (raw.keyring === null) return ok({ ack: ack.value, keyring: null });
  const keyringPath = [...path, "keyring"];
  if (!isRecord(raw.keyring)) return fail(keyringPath);
  const keyringKeys = exactKeys(raw.keyring, ["groupId", "currentEpoch", "sealedKeyring"], keyringPath);
  if (!keyringKeys.ok) return keyringKeys;
  const groupId = id(raw.keyring.groupId, [...keyringPath, "groupId"]);
  if (!groupId.ok) return groupId;
  const currentEpoch = int(raw.keyring.currentEpoch, [...keyringPath, "currentEpoch"]);
  if (!currentEpoch.ok) return currentEpoch;
  const sealedKeyring = pgBytea(raw.keyring.sealedKeyring, [...keyringPath, "sealedKeyring"]);
  if (!sealedKeyring.ok) return sealedKeyring;
  return ok({
    ack: ack.value,
    keyring: { groupId: groupId.value, currentEpoch: currentEpoch.value, sealedKeyring: sealedKeyring.value },
  });
}

export type SealedOpenAssignmentRoom = SealedRoomSummary & { joined: boolean };

function decodeOpenAssignmentRoom(
  raw: unknown,
  path: Path,
): ValidationResult<SealedOpenAssignmentRoom, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const { joined: joinedRaw, ...summaryRaw } = raw;
  const joined = bool(joinedRaw, [...path, "joined"]);
  if (!joined.ok) return joined;
  const summary = decodeSealedRoomSummary(summaryRaw, path);
  return summary.ok ? ok({ ...summary.value, joined: joined.value }) : summary;
}

export function decodeOpenAssignmentRooms(
  raw: unknown,
  path: Path = []
): ValidationResult<SealedOpenAssignmentRoom[], WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["rooms"], path);
  if (!keys.ok) return keys;
  return arrayOf(raw.rooms, [...path, "rooms"], decodeOpenAssignmentRoom);
}

export function decodeHostedAssignmentRooms(
  raw: unknown,
  path: Path = []
): ValidationResult<SealedRoomSummary[], WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["rooms"], path);
  if (!keys.ok) return keys;
  return arrayOf(raw.rooms, [...path, "rooms"], decodeSealedRoomSummary);
}

export interface AnnounceAssignmentRoomResult {
  eventId: number;
}

export function decodeAnnounceAssignmentRoomResult(
  raw: unknown,
  path: Path = []
): ValidationResult<AnnounceAssignmentRoomResult, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["eventId"], path);
  if (!keys.ok) return keys;
  const eventId = int(raw.eventId, [...path, "eventId"]);
  return eventId.ok ? ok({ eventId: eventId.value }) : eventId;
}
