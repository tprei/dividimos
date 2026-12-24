import { changeRoom } from "@/rooms/application/change-room";
import { forgetRoomCredentials } from "@/rooms/application/load-room";
import type { RoomView } from "@/rooms/domain/room";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { rpc } from "@/shared/backend/rpc";

export interface RoomRevisionInput {
  roomId: string;
  expectedRevision: number;
}

export function closeRoom(
  input: RoomRevisionInput
): Promise<RoomView> {
  return changeRoom(input.roomId, () =>
    rpc(
      "close_assignment_room",
      { p_room_id: input.roomId, p_expected_revision: input.expectedRevision },
      decodeSealedRoomView
    )
  );
}

export async function cancelRoom(
  input: RoomRevisionInput
): Promise<RoomView> {
  const view = await changeRoom(input.roomId, () =>
    rpc(
      "cancel_assignment_room",
      { p_room_id: input.roomId, p_expected_revision: input.expectedRevision },
      decodeSealedRoomView
    )
  );
  forgetRoomCredentials(input.roomId);
  return view;
}
