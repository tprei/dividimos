import { toPgBytea } from "@/lib/e2ee/bytes";
import type { Database } from "@/types/database";
import type { CreateAssignmentRoomInput } from "./assignment-rooms";

export function keyedRoomArgs(input: CreateAssignmentRoomInput, transport: {
  roomId: string; joinToken: string; ownerKeyCt: Uint8Array; groupKey: { epoch: number; ct: Uint8Array } | null;
}): Database["public"]["Functions"]["create_keyed_assignment_room"]["Args"] {
  return {
    p_room_id: transport.roomId, p_join_token: transport.joinToken, p_group_target: input.groupTarget,
    p_header: input.header, p_items: input.items.map((item) => ({ ...item })), p_participants: input.participants,
    p_room_owner_key_ct: toPgBytea(transport.ownerKeyCt),
    p_group_room_key: transport.groupKey && { epoch: transport.groupKey.epoch, ct: toPgBytea(transport.groupKey.ct) },
  };
}
