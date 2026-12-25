import type { RoomSnapshot } from "@/rooms/domain/room";
import { projectRoomMoney, type RoomMoneyProjection } from "@/rooms/domain/room-preview";

export function roomMoney(room: RoomSnapshot): RoomMoneyProjection {
  const projection = projectRoomMoney(room);
  if (!projection.ok) throw new Error(`the sample bill does not add up: ${projection.issue.code}`);
  return projection.value;
}
