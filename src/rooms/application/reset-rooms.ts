import { forgetRoomTopics } from "@/rooms/application/load-room";
import { useRoomStore } from "@/rooms/application/room-store";
import { resetRoomEdits } from "@/rooms/application/save-item-edits";

export function resetRoomRuntime(): void {
  forgetRoomTopics();
  resetRoomEdits();
  useRoomStore.getState().reset();
}
