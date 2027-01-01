import {
  type LedgerRoomKey,
  type RoomFinalizationParticipant,
  type RoomCompletionAction,
  type RoomLedgerCompletion,
  type RoomLedgerGuestRedeem,
  type SealedRoomSummary,
} from "@/rooms/domain/room";
import * as z from "zod/mini";
import type { ValidationResult } from "@/shared/kernel/result";
import {
  decodeWire,
  ok,
  PgByteaBytes,
  PgByteaHex,
  WireBool,
  wireDecoder,
  WireId,
  WireInt,
  type Path,
  type WireIssue,
} from "@/shared/kernel/wire";
import { MutationAckSchema } from "@/ledger/infrastructure/mutation-ack-wire";
import { SEALED_ROOM_SUMMARY_SHAPE, SealedRoomSummarySchema } from "./sealed-room-wire";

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
}) satisfies z.ZodMiniType<RoomFinalizationParticipant>;
const RoomFinalizationParticipantsSchema = z.array(RoomFinalizationParticipantSchema);

export const decodeRoomFinalizationParticipants = wireDecoder(RoomFinalizationParticipantsSchema);

const LedgerCompletionSchema = z.strictObject({
  roomId: WireId,
  versionNo: WireInt,
  lifecycle: z.enum(["active", "deleted"]),
  billCt: PgByteaHex,
  action: CompletionActionSchema,
  guestBills: z.nullable(z.strictObject({ count: WireInt, changedAtSeq: WireInt })),
}) satisfies z.ZodMiniType<RoomLedgerCompletion>;

export const decodeRoomLedgerCompletion = wireDecoder(LedgerCompletionSchema);

const GuestRedeemSchema = z.strictObject({
  ack: MutationAckSchema,
  keyring: z.nullable(z.strictObject({ groupId: WireId, currentEpoch: WireInt, sealedKeyring: PgByteaHex })),
}) satisfies z.ZodMiniType<RoomLedgerGuestRedeem>;

export const decodeRoomLedgerGuestRedeem = wireDecoder(GuestRedeemSchema);

const OpenRoomSchema = z.strictObject({ joined: WireBool, ...SEALED_ROOM_SUMMARY_SHAPE });
export type SealedOpenRoom = z.output<typeof OpenRoomSchema>;
const OpenRoomsSchema = z.strictObject({ rooms: z.array(OpenRoomSchema) });

export function decodeOpenRooms(raw: unknown, path: Path = []): ValidationResult<SealedOpenRoom[], WireIssue> {
  const decoded = decodeWire(OpenRoomsSchema, raw, path);
  return decoded.ok ? ok(decoded.value.rooms) : decoded;
}

const HostedRoomsSchema = z.strictObject({ rooms: z.array(SealedRoomSummarySchema) });

export function decodeHostedRooms(raw: unknown, path: Path = []): ValidationResult<SealedRoomSummary[], WireIssue> {
  const decoded = decodeWire(HostedRoomsSchema, raw, path);
  return decoded.ok ? ok(decoded.value.rooms) : decoded;
}

const AnnounceResultSchema = z.strictObject({ eventId: WireInt });
export type AnnounceRoomResult = z.output<typeof AnnounceResultSchema>;

export const decodeAnnounceRoomResult = wireDecoder(AnnounceResultSchema);

const LedgerRoomKeySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("owner"), ct: PgByteaHex }),
  z.strictObject({
    kind: z.literal("group"),
    groupId: WireId,
    epoch: WireInt.check(z.gte(1)),
    ct: PgByteaHex,
  }),
]) satisfies z.ZodMiniType<LedgerRoomKey>;

export const decodeLedgerRoomKey = wireDecoder(LedgerRoomKeySchema);

const RoomNumberSetSchema = z.strictObject({ lifetimeSeconds: WireInt });
const RoomNumberFoundSchema = z.strictObject({ inviteCt: z.nullable(PgByteaBytes) });

export function decodeRoomNumberSet(raw: unknown): ValidationResult<{ lifetimeSeconds: number }, WireIssue> {
  return decodeWire(RoomNumberSetSchema, raw, []);
}

export function decodeRoomNumberFound(raw: unknown): ValidationResult<{ inviteCt: Uint8Array | null }, WireIssue> {
  return decodeWire(RoomNumberFoundSchema, raw, []);
}
