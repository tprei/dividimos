import { z } from "zod/mini";
import type { ValidationResult } from "@/shared/kernel/result";
import { UserProfileSchema } from "@/people/infrastructure/profile-wire";
import { MutationAckSchema } from "@/ledger/infrastructure/mutation-ack-wire";
import {
  decodeWire,
  PgByteaBytes,
  type Path,
  rejectAt,
  WireBool,
  WireId,
  WireInt,
  WireString,
} from "@/shared/kernel/wire";
import type { AssignmentRoomStatus } from "@/rooms/domain/room";
import type { WireIssue } from "@/shared/kernel/wire";

const ROOM_STATUSES: readonly AssignmentRoomStatus[] = ["open", "closed", "finalized", "cancelled"];

const RoomItemSchema = z.strictObject({
  id: WireId,
  ordinal: WireInt,
  revision: WireInt,
  quantityMilliunits: WireInt,
  ct: PgByteaBytes,
  splitMode: z.enum(["per_unit", "shared"]),
});
export type SealedRoomItem = z.output<typeof RoomItemSchema>;

const RoomParticipantSchema = z
  .strictObject({
    id: WireId,
    ordinal: WireInt,
    isGuest: WireBool,
    removed: WireBool,
    erased: WireBool,
    done: WireBool,
    personCt: z.nullable(PgByteaBytes),
  })
  .check(
    z.refine((participant) => participant.erased === (participant.personCt === null), {
      path: ["erased"],
    }),
  );
export type SealedRoomParticipant = z.output<typeof RoomParticipantSchema>;

const RoomClaimSchema = z.strictObject({ itemId: WireId, participantId: WireId, ticks: WireInt });
export type SealedRoomClaim = z.output<typeof RoomClaimSchema>;

const RoomSnapshotSchema = z.strictObject({
  id: WireId,
  revision: WireInt,
  status: z.enum(ROOM_STATUSES),
  headerCt: PgByteaBytes,
  summaryCt: PgByteaBytes,
  selfParticipantId: WireId,
  items: z.array(RoomItemSchema),
  participants: z.array(RoomParticipantSchema),
  claims: z.array(RoomClaimSchema),
  topic: z.nullable(WireString),
});
export type SealedRoomSnapshot = z.output<typeof RoomSnapshotSchema>;

const GroupTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("existing"), groupId: WireId }),
  z.strictObject({ kind: z.literal("new") }),
]);
export type SealedGroupTarget = z.output<typeof GroupTargetSchema>;

type ParticipantRefOutput =
  | { participantId: string; kind: "user"; id: string }
  | { participantId: string; kind: "guest"; id: string | null };

const ParticipantRefSchema = z.pipe(
  z.strictObject({ participantId: WireId, kind: z.enum(["user", "guest"]), id: z.nullable(WireId) }),
  z.transform((ref, ctx): ParticipantRefOutput => {
    if (ref.kind === "guest") return { participantId: ref.participantId, kind: "guest", id: ref.id };
    if (ref.id === null) return rejectAt(ctx, ["id"]);
    return { participantId: ref.participantId, kind: "user", id: ref.id };
  }),
);
export type SealedParticipantRef = z.output<typeof ParticipantRefSchema>;

const SealedRoomViewSchema = z.discriminatedUnion("role", [
  z.strictObject({ role: z.literal("participant"), room: RoomSnapshotSchema }),
  z.strictObject({
    role: z.literal("host"),
    room: RoomSnapshotSchema,
    groupTarget: GroupTargetSchema,
    participantRefs: z.array(ParticipantRefSchema),
  }),
]);
export type SealedRoomView = z.output<typeof SealedRoomViewSchema>;

const ClaimerSchema = z.strictObject({
  participantId: WireId,
  userId: z.nullable(WireId),
  personCt: z.nullable(PgByteaBytes),
});
export type SealedRoomClaimer = z.output<typeof ClaimerSchema>;

export const SEALED_ROOM_SUMMARY_SHAPE = {
  id: WireId,
  groupId: z.nullable(WireId),
  status: z.enum(ROOM_STATUSES),
  revision: WireInt,
  headerCt: PgByteaBytes,
  summaryCt: PgByteaBytes,
  itemCount: WireInt,
  ownedItemCount: WireInt,
  claimers: z.array(ClaimerSchema),
  host: UserProfileSchema,
  createdAt: WireString,
  expenseId: z.nullable(WireId),
};

export const SealedRoomSummarySchema = z.strictObject(SEALED_ROOM_SUMMARY_SHAPE);
export type SealedRoomSummary = z.output<typeof SealedRoomSummarySchema>;

const FinalizeSealedRoomResultSchema = z.strictObject({
  room: SealedRoomViewSchema,
  ack: MutationAckSchema,
});
export type FinalizeSealedRoomResult = z.output<typeof FinalizeSealedRoomResultSchema>;

export function decodeSealedRoomView(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedRoomView, WireIssue> {
  return decodeWire(SealedRoomViewSchema, raw, path);
}

export function decodeSealedRoomSummary(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedRoomSummary, WireIssue> {
  return decodeWire(SealedRoomSummarySchema, raw, path);
}

export function decodeFinalizeSealedRoomResult(
  raw: unknown,
  path: Path = [],
): ValidationResult<FinalizeSealedRoomResult, WireIssue> {
  return decodeWire(FinalizeSealedRoomResultSchema, raw, path);
}
