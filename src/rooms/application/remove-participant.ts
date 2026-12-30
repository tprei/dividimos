import { changeRoom } from "@/rooms/application/change-room";
import { withinDeadline } from "@/shared/backend/write-deadline";
import { mayBeLostResponse, loadRoom } from "@/rooms/application/load-room";
import type { RoomView } from "@/rooms/domain/room";
import {
  forgetRoomJoinToken,
  readCredentials,
  randomToken,
  writeCredentials,
} from "@/rooms/infrastructure/room-credentials";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { rpc } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";

export interface RemoveRoomParticipantInput {
  roomId: string;
  participantId: string;
  expectedRevision: number;
}

export async function removeRoomParticipant({
  roomId,
  participantId,
  expectedRevision,
}: RemoveRoomParticipantInput): Promise<RoomView> {
  const session = currentSession();
  const credentials = readCredentials(roomId);
  const joinToken = randomToken("armj1");
  const send = () =>
    changeRoom(roomId, () =>
      rpc(
        "remove_assignment_room_participant",
        {
          p_room_id: roomId,
          p_participant_id: participantId,
          p_expected_revision: expectedRevision,
          p_join_token: joinToken,
        },
        decodeSealedRoomView,
      ),
    );
  writeCredentials(roomId, { ...credentials, joinToken });
  try {
    return await send();
  } catch (error) {
    session.assertCurrent();
    if (!mayBeLostResponse(error)) {
      writeCredentials(roomId, credentials);
      throw error;
    }
  }
  try {
    return await send();
  } catch (error) {
    session.assertCurrent();
    const view = await withinDeadline(loadRoom(roomId)).catch(() => null);
    session.assertCurrent();
    if (view?.room.participants.some(({ id, removed }) => id === participantId && removed)) return view;
    if (view && !mayBeLostResponse(error)) writeCredentials(roomId, credentials);
    else forgetRoomJoinToken(roomId);
    throw error;
  }
}
