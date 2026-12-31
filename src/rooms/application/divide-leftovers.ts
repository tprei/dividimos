import { changeRoom } from "@/rooms/application/change-room";
import type { DivideLeftoversInput, RoomView } from "@/rooms/domain/room";

export async function splitRoomLeftovers(input: DivideLeftoversInput): Promise<RoomView> {
  return changeRoom(input.roomId, "split_assignment_room_leftovers", () => ({
    p_room_id: input.roomId,
    p_items: input.items.map(({ itemId, expectedItemRevision }) => ({ itemId, expectedItemRevision })),
    p_participant_ids: input.participantIds,
  }));
}
