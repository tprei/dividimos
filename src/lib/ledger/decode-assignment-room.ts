import { z } from "zod/mini";
import type { ValidationResult } from "@/shared/kernel/result";
import {
  decodeWire,
  ok,
  PgByteaHex,
  type Path,
  WireBool,
  WireId,
  WireInt,
} from "@/lib/wire";
import type {
  AssignmentRoomCompletionAction,
  AssignmentRoomLedgerCompletion,
  AssignmentRoomLedgerGuestRedeem,
} from "@/types/assignment-room";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import type { WireIssue } from "../wire";
import { MutationAckSchema } from "./decode-mutation-ack";
import {
  SEALED_ROOM_SUMMARY_SHAPE,
  SealedRoomSummarySchema,
  type SealedRoomSummary,
} from "./decode-sealed-room";

export interface AssignmentRoomExpenseMetadata {
  id: string;
  hostUserId: string;
}

export interface ExpenseContext {
  detail: ExpenseDetail;
  assignmentRoom: AssignmentRoomExpenseMetadata | null;
}

const CompletionActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("view_expense"), expenseId: WireId, groupId: WireId }),
  z.strictObject({ kind: z.literal("accept_invitation"), expenseId: WireId, groupId: WireId }),
  z.strictObject({ kind: z.literal("claim_guest") }),
  z.strictObject({ kind: z.literal("sign_in") }),
  z.strictObject({ kind: z.literal("unavailable") }),
]) satisfies z.ZodMiniType<AssignmentRoomCompletionAction>;

const RoomFinalizationParticipantSchema = z.strictObject({
  roomParticipantId: WireId,
  userId: z.nullable(WireId),
});
export type RoomFinalizationParticipant = z.output<typeof RoomFinalizationParticipantSchema>;
const RoomFinalizationParticipantsSchema = z.array(RoomFinalizationParticipantSchema);

export function decodeRoomFinalizationParticipants(
  raw: unknown,
  path: Path = [],
): ValidationResult<RoomFinalizationParticipant[], WireIssue> {
  return decodeWire(RoomFinalizationParticipantsSchema, raw, path);
}

const LedgerCompletionSchema = z.strictObject({
  roomId: WireId,
  versionNo: WireInt,
  lifecycle: z.enum(["active", "deleted"]),
  billCt: PgByteaHex,
  action: CompletionActionSchema,
}) satisfies z.ZodMiniType<AssignmentRoomLedgerCompletion>;

export function decodeAssignmentRoomLedgerCompletion(
  raw: unknown,
  path: Path = [],
): ValidationResult<AssignmentRoomLedgerCompletion, WireIssue> {
  return decodeWire(LedgerCompletionSchema, raw, path);
}

const GuestRedeemSchema = z.strictObject({
  ack: MutationAckSchema,
  keyring: z.nullable(
    z.strictObject({ groupId: WireId, currentEpoch: WireInt, sealedKeyring: PgByteaHex }),
  ),
}) satisfies z.ZodMiniType<AssignmentRoomLedgerGuestRedeem>;

export function decodeAssignmentRoomLedgerGuestRedeem(
  raw: unknown,
  path: Path = [],
): ValidationResult<AssignmentRoomLedgerGuestRedeem, WireIssue> {
  return decodeWire(GuestRedeemSchema, raw, path);
}

const OpenAssignmentRoomSchema = z.strictObject({ joined: WireBool, ...SEALED_ROOM_SUMMARY_SHAPE });
export type SealedOpenAssignmentRoom = z.output<typeof OpenAssignmentRoomSchema>;
const OpenRoomsSchema = z.strictObject({ rooms: z.array(OpenAssignmentRoomSchema) });

export function decodeOpenAssignmentRooms(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedOpenAssignmentRoom[], WireIssue> {
  const decoded = decodeWire(OpenRoomsSchema, raw, path);
  return decoded.ok ? ok(decoded.value.rooms) : decoded;
}

const HostedRoomsSchema = z.strictObject({ rooms: z.array(SealedRoomSummarySchema) });

export function decodeHostedAssignmentRooms(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedRoomSummary[], WireIssue> {
  const decoded = decodeWire(HostedRoomsSchema, raw, path);
  return decoded.ok ? ok(decoded.value.rooms) : decoded;
}

const AnnounceResultSchema = z.strictObject({ eventId: WireInt });
export type AnnounceAssignmentRoomResult = z.output<typeof AnnounceResultSchema>;

export function decodeAnnounceAssignmentRoomResult(
  raw: unknown,
  path: Path = [],
): ValidationResult<AnnounceAssignmentRoomResult, WireIssue> {
  return decodeWire(AnnounceResultSchema, raw, path);
}
