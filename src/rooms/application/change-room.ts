import { loadRoom, openRoomWire, publishRoom } from "@/rooms/application/load-room";
import { useRoomStore } from "@/rooms/application/room-store";
import type { RoomView } from "@/rooms/domain/room";
import type { SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { currentSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";

export async function changeRoom(
  roomId: string,
  request: () => Promise<SealedRoomView>,
): Promise<RoomView> {
  const attempt = useRoomStore.getState().capture(roomId);
  const session = currentSession();
  try {
    const view = await openRoomWire(roomId, await request());
    publishRoom(view, attempt, session);
    return view;
  } catch (error) {
    if (error instanceof RequestError && (error.code === "stale_version" || error.code === "item_unavailable")) {
      await loadRoom(roomId).catch(() => undefined);
    }
    throw error;
  }
}

/** One change per item at a time: a second one while the first is on its way is refused. */
export async function changeRoomItem(
  { roomId, itemId }: { roomId: string; itemId: string },
  request: () => Promise<SealedRoomView>,
): Promise<RoomView> {
  if (!useRoomStore.getState().beginItemMutation(roomId, itemId)) throw new RequestError("item_unavailable");
  try {
    return await changeRoom(roomId, request);
  } finally {
    useRoomStore.getState().endItemMutation(roomId, itemId);
  }
}
