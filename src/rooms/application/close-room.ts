import { changeRoom } from "@/rooms/application/change-room";
import { forgetRoomCredentials } from "@/rooms/application/load-room";
import type { RoomView } from "@/rooms/domain/room";

export interface RoomRevisionInput {
  roomId: string;
  expectedRevision: number;
}

export function closeRoom(input: RoomRevisionInput): Promise<RoomView> {
  return changeRoom(input.roomId, "close_assignment_room", () => ({
    p_room_id: input.roomId,
    p_expected_revision: input.expectedRevision,
  }));
}

export async function cancelRoom(input: RoomRevisionInput): Promise<RoomView> {
  const view = await changeRoom(input.roomId, "cancel_assignment_room", () => ({
    p_room_id: input.roomId,
    p_expected_revision: input.expectedRevision,
  }));
  forgetRoomCredentials(input.roomId);
  return view;
}
