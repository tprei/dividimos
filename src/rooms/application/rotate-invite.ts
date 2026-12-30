import { changeRoom } from "@/rooms/application/change-room";
import { mayBeLostResponse } from "@/rooms/application/load-room";
import { readRoomKey } from "@/rooms/application/read-room-key";
import { useRoomStore } from "@/rooms/application/room-store";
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
import { RequestError } from "@/shared/kernel/request-error";

function isReplacedCode(error: unknown): boolean {
  return error instanceof RequestError && error.code === "stale_version";
}

/**
 * Replaces the room's invite code. Each request says which revision of the room this device had seen, so one that
 * arrives after a newer code was set is refused instead of putting an older code back. When the room moved on without
 * this device noticing, `changeRoom` has read it by the time the same code is sent again.
 */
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
        {
          p_room_id: roomId,
          p_join_token: joinToken,
          p_known_revision: useRoomStore.getState().rooms[roomId]?.view?.room.revision ?? 1,
        },
        decodeSealedRoomView,
      ),
    );
  writeCredentials(roomId, { ...credentials, joinToken });
  try {
    return await send();
  } catch (error) {
    session.assertCurrent();
    if (!mayBeLostResponse(error) && !isReplacedCode(error)) {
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
