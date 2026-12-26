import { loadRoom, openRoomWire, publishRoomChange } from "@/rooms/application/load-room";
import { useRoomStore } from "@/rooms/application/room-store";
import type { RoomView } from "@/rooms/domain/room";
import type { SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";

const OUTDATED: ReadonlySet<RequestErrorCode> = new Set(["stale_version", "item_unavailable", "invalid_operation"]);
const WRITE_DEADLINE_MS = 15_000;

export async function withinDeadline<T>(task: Promise<T>): Promise<T> {
  const expired = Promise.withResolvers<never>();
  const timer = setTimeout(() => expired.reject(new RequestError("network")), WRITE_DEADLINE_MS);
  try {
    return await Promise.race([task, expired.promise]);
  } finally {
    clearTimeout(timer);
  }
}

export async function changeRoom(
  roomId: string,
  request: () => Promise<SealedRoomView>,
): Promise<RoomView> {
  const { epoch } = useRoomStore.getState();
  try {
    const view = await openRoomWire(roomId, await withinDeadline(request()));
    publishRoomChange(view, epoch);
    return view;
  } catch (error) {
    if (error instanceof RequestError && OUTDATED.has(error.code)) {
      await withinDeadline(loadRoom(roomId)).catch(() => undefined);
    }
    throw error;
  }
}
