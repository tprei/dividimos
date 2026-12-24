import { changeRoom } from "@/rooms/application/change-room";
import { mayBeLostResponse, loadRoom } from "@/rooms/application/load-room";
import { readRoomKey } from "@/rooms/application/read-room-key";
import type { RoomView } from "@/rooms/domain/room";
import { randomToken, readCredentials, rememberRoomKey, writeCredentials } from "@/rooms/infrastructure/room-credentials";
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
  writeCredentials(roomId, { ...credentials, joinToken });
  try {
    return await changeRoom(roomId, () =>
      rpc(
        "rotate_assignment_room_join",
        { p_room_id: roomId, p_join_token: joinToken },
        decodeSealedRoomView
      )
    );
  } catch (error) {
    session.assertCurrent();
    if (mayBeLostResponse(error)) {
      const recovered = await loadRoom(roomId).catch(() => null);
      if (recovered) return recovered;
      throw error;
    }
    writeCredentials(roomId, credentials);
    throw error;
  }
}
