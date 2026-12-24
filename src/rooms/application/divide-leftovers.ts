import { changeRoom } from "@/rooms/application/change-room";
import type { DivideLeftoversInput, RoomView } from "@/rooms/domain/room";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { rpc } from "@/shared/backend/rpc";

export async function splitRoomLeftovers(
  input: DivideLeftoversInput
): Promise<RoomView> {
  return changeRoom(input.roomId, () =>
    rpc(
      "split_assignment_room_leftovers",
      {
        p_room_id: input.roomId,
        p_items: input.items.map(({ itemId, expectedItemRevision }) => ({ itemId, expectedItemRevision })),
        p_participant_ids: input.participantIds,
      },
      decodeSealedRoomView
    )
  );
}
