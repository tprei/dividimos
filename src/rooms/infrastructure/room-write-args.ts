import { importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealRoomDraft, type RoomItemV1, type RoomPersonV1, type SealedRoomDraft } from "@/rooms/infrastructure/room-draft-format";
import { isItemIcon, type ItemIcon } from "@/expenses/domain/item-icons";
import type { Database } from "@/shared/backend/database";
import type { CreateAssignmentRoomInput } from "@/rooms/application/room-actions";
import { LedgerError } from "@/shared/kernel/request-error";

export interface KeyedRoomTransport {
  roomId: string;
  joinToken: string;
  ownerKeyCt: Uint8Array;
  groupRoomKey: { epoch: number; ct: Uint8Array } | null;
  draft: SealedRoomDraft;
}

type CreateRoomArgs = Database["public"]["Functions"]["create_assignment_room"]["Args"];

function iconOf(icon: string | undefined): ItemIcon | null {
  if (icon === undefined) return null;
  if (!isItemIcon(icon)) throw new LedgerError("invalid_argument");
  return icon;
}

export async function sealCreateRoomDraft(
  input: CreateAssignmentRoomInput,
  roomId: string,
  roomKey: Uint8Array,
): Promise<SealedRoomDraft> {
  return sealRoomDraft({
    roomId,
    key: await importAeadKey(roomKey),
    header: {
      v: 1,
      title: input.header.title,
      occurredOn: input.header.occurredOn,
      serviceFeeBasisPoints: input.header.serviceFeeBasisPoints,
      fixedFeeCents: input.header.fixedFeeCents,
      newGroupName: input.groupTarget.kind === "new" ? input.groupTarget.name : null,
    },
    items: input.items.map((item, ordinal): RoomItemV1 & { id: string; ordinal: number } => ({
      v: 1,
      id: crypto.randomUUID(),
      ordinal,
      description: item.description,
      quantityMilliunits: item.quantityMilliunits,
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalPriceCents,
      icon: iconOf(item.icon),
    })),
    people: input.participants.map((participant): RoomPersonV1 & { id: string } => ({
      v: 1,
      id: participant.id,
      displayName: participant.displayName,
      avatarUrl: null,
    })),
  });
}

export function keyedRoomArgs(input: CreateAssignmentRoomInput, transport: KeyedRoomTransport): CreateRoomArgs {
  const accountOf = new Map(input.participants.map((participant) => [participant.id, participant.userId] as const));
  return {
    p_room_id: transport.roomId,
    p_group_target: input.groupTarget.kind === "new"
      ? { kind: "new" }
      : { kind: "existing", groupId: input.groupTarget.groupId },
    p_header_ct: toPgBytea(transport.draft.headerCt),
    p_summary_ct: toPgBytea(transport.draft.summaryCt),
    p_items: transport.draft.items.map((item) => ({
      id: item.id,
      ordinal: item.ordinal,
      quantityMilliunits: item.quantityMilliunits,
      ct: toPgBytea(item.ct),
      splitMode: input.items[item.ordinal].splitMode,
    })),
    p_participants: transport.draft.people.map((person) => {
      const userId = accountOf.get(person.id);
      if (userId === undefined) throw new LedgerError("invalid_wire");
      return { id: person.id, userId, ct: toPgBytea(person.ct) };
    }),
    p_join_token: transport.joinToken,
    p_room_owner_key_ct: toPgBytea(transport.ownerKeyCt),
    p_group_room_key: transport.groupRoomKey === null
      ? null
      : { epoch: transport.groupRoomKey.epoch, ct: toPgBytea(transport.groupRoomKey.ct) },
  };
}
