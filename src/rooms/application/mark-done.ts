import { changeRoom } from "@/rooms/application/change-room";
import type { RoomView } from "@/rooms/domain/room";
import { readCredentials } from "@/rooms/infrastructure/room-credentials";
import { RequestError } from "@/shared/kernel/request-error";

export async function setRoomParticipantDone(input: { roomId: string; done: boolean }): Promise<RoomView> {
  const memberToken = readCredentials(input.roomId).memberToken;
  if (!memberToken) throw new RequestError("invalid_token");
  return changeRoom(input.roomId, "set_assignment_room_participant_done", () => ({
    p_room_id: input.roomId,
    p_member_token: memberToken,
    p_done: input.done,
  }));
}
