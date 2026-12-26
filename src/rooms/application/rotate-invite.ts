import { changeRoom } from "@/rooms/application/change-room";
import { mayBeLostResponse } from "@/rooms/application/load-room";
import { readRoomKey } from "@/rooms/application/read-room-key";
import type { RoomView } from "@/rooms/domain/room";
import {
  forgetRoomJoinToken,
  randomToken,
  readCredentials,
  rememberRoomKey,
  writeCredentials,
} from "@/rooms/infrastructure/room-credentials";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { rpc } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";

export async function rotateRoomJoin(roomId: string): Promise<RoomView> {
  const session = currentSession();
  const roomKey = await readRoomKey(roomId, "host");
  session.assertCurrent();
  rememberRoomKey(roomId, roomKey);
  const credentials = readCredentials(roomId);
  const joinToken = randomToken("armj1");
  const send = () =>
    changeRoom(roomId, () =>
      rpc(
        "rotate_assignment_room_join",
        { p_room_id: roomId, p_join_token: joinToken },
        decodeSealedRoomView
      )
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
    forgetRoomJoinToken(roomId);
    throw error;
  }
}
