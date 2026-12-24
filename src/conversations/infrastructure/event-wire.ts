import type { LedgerPosition, LedgerEvent } from "@/conversations/domain/message";
import type { EventKind } from "@/ledger/domain/event-kind";
import { SealedRoomSummarySchema } from "@/rooms/infrastructure/sealed-room-wire";
import { WireInt, WireId, JsonObject, WireString, type Path, type WireIssue, decodeWire } from "@/shared/kernel/wire";
import { UserProfileSchema } from "@/people/infrastructure/profile-wire";
import type { ValidationResult } from "@/shared/kernel/result";
import type { AssignmentRoomAccess } from "@/rooms/domain/room";
import { z } from "zod/mini";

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

const ROOM_ACCESS: readonly AssignmentRoomAccess[] = ["none", "joined", "removed"];

const LedgerPositionSchema = z.nullable(
  z.strictObject({
    seq: WireInt,
    versionNo: z.nullable(WireInt),
  }),
) satisfies z.ZodMiniType<LedgerPosition | null>;

export const LedgerEventSchema = z.pipe(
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
