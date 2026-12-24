import { loadRoom, openRoomWire, publishRoomChange } from "@/rooms/application/load-room";
import { useRoomStore } from "@/rooms/application/room-store";
import type { RoomView } from "@/rooms/domain/room";
import type { SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { currentSession } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";

const OUTDATED: ReadonlySet<RequestErrorCode> = new Set(["stale_version", "item_unavailable", "invalid_operation"]);

export async function changeRoom(
  roomId: string,
  request: () => Promise<SealedRoomView>,
): Promise<RoomView> {
  const { epoch } = useRoomStore.getState();
  const session = currentSession();
  try {
    const view = await openRoomWire(roomId, await request());
    publishRoomChange(view, epoch, session);
    return view;
  } catch (error) {
    if (error instanceof RequestError && OUTDATED.has(error.code)) {
      await loadRoom(roomId).catch(() => undefined);
    }
    throw error;
  }
}
