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
} from "@/shared/kernel/wire";
import type { RoomCompletionAction, RoomLedgerCompletion, RoomLedgerGuestRedeem } from "@/rooms/domain/room";
import type { WireIssue } from "@/shared/kernel/wire";
import { MutationAckSchema } from "@/ledger/infrastructure/mutation-ack-wire";
import {
  SEALED_ROOM_SUMMARY_SHAPE,
  SealedRoomSummarySchema,
  type SealedRoomSummary,
} from "./sealed-room-wire";

const CompletionActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("view_expense"), expenseId: WireId, groupId: WireId }),
  z.strictObject({ kind: z.literal("accept_invitation"), expenseId: WireId, groupId: WireId }),
  z.strictObject({ kind: z.literal("claim_guest") }),
  z.strictObject({ kind: z.literal("sign_in") }),
  z.strictObject({ kind: z.literal("unavailable") }),
]) satisfies z.ZodMiniType<RoomCompletionAction>;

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
}) satisfies z.ZodMiniType<RoomLedgerCompletion>;

export function decodeRoomLedgerCompletion(
  raw: unknown,
  path: Path = [],
): ValidationResult<RoomLedgerCompletion, WireIssue> {
  return decodeWire(LedgerCompletionSchema, raw, path);
}

const GuestRedeemSchema = z.strictObject({
  ack: MutationAckSchema,
  keyring: z.nullable(
    z.strictObject({ groupId: WireId, currentEpoch: WireInt, sealedKeyring: PgByteaHex }),
  ),
}) satisfies z.ZodMiniType<RoomLedgerGuestRedeem>;

export function decodeRoomLedgerGuestRedeem(
  raw: unknown,
  path: Path = [],
): ValidationResult<RoomLedgerGuestRedeem, WireIssue> {
  return decodeWire(GuestRedeemSchema, raw, path);
}

const OpenRoomSchema = z.strictObject({ joined: WireBool, ...SEALED_ROOM_SUMMARY_SHAPE });
export type SealedOpenRoom = z.output<typeof OpenRoomSchema>;
const OpenRoomsSchema = z.strictObject({ rooms: z.array(OpenRoomSchema) });

export function decodeOpenRooms(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedOpenRoom[], WireIssue> {
  const decoded = decodeWire(OpenRoomsSchema, raw, path);
  return decoded.ok ? ok(decoded.value.rooms) : decoded;
}

const HostedRoomsSchema = z.strictObject({ rooms: z.array(SealedRoomSummarySchema) });

export function decodeHostedRooms(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedRoomSummary[], WireIssue> {
  const decoded = decodeWire(HostedRoomsSchema, raw, path);
  return decoded.ok ? ok(decoded.value.rooms) : decoded;
}

const AnnounceResultSchema = z.strictObject({ eventId: WireInt });
export type AnnounceRoomResult = z.output<typeof AnnounceResultSchema>;

export function decodeAnnounceRoomResult(
  raw: unknown,
  path: Path = [],
): ValidationResult<AnnounceRoomResult, WireIssue> {
  return decodeWire(AnnounceResultSchema, raw, path);
}
