import { changeRoom } from "@/rooms/application/change-room";
import { mayBeLostResponse, loadRoom } from "@/rooms/application/load-room";
import type { RoomView } from "@/rooms/domain/room";
import { readCredentials, randomToken, writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { rpc } from "@/shared/backend/rpc";

export interface RemoveRoomParticipantInput {
  roomId: string;
  participantId: string;
  expectedRevision: number;
}

export async function removeRoomParticipant(
  input: RemoveRoomParticipantInput
): Promise<RoomView> {
  const credentials = readCredentials(input.roomId);
  const joinToken = randomToken("armj1");
  writeCredentials(input.roomId, { ...credentials, joinToken });
  try {
    return await changeRoom(input.roomId, () =>
      rpc(
        "remove_assignment_room_participant",
        {
          p_room_id: input.roomId,
          p_participant_id: input.participantId,
          p_expected_revision: input.expectedRevision,
          p_join_token: joinToken,
        },
        decodeSealedRoomView
      )
    );
  } catch (error) {
    if (mayBeLostResponse(error)) {
      const recovered = await loadRoom(input.roomId).catch(() => null);
      if (recovered) return recovered;
      throw error;
    }
    writeCredentials(input.roomId, credentials);
    throw error;
  }
}
