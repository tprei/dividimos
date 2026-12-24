import type { RoomAccess, RoomSummary } from "@/rooms/domain/room";
import type { AppState } from "@/store/app-store";

export function selectRoomSummary(
  state: AppState,
  roomId: string,
): RoomSummary | null {
  return state.assignmentRoomSummaries[roomId] ?? null;
}

export function selectRoomAccess(
  state: AppState,
  summary: RoomSummary,
  meId: string | null,
  embedded: RoomAccess | undefined,
): RoomAccess {
  const live = state.assignmentRoomAccess[summary.id];
  if (live !== undefined) return live;
  const listed =
    summary.groupId !== null &&
    (state.openAssignmentRoomsByGroupId[summary.groupId]?.some(
      (room) => room.id === summary.id && room.joined,
    ) ?? false);
  if (listed) return "joined";
  if (
    meId !== null &&
    summary.locked === false &&
    summary.claimers.some((claimer) => claimer.userId === meId)
  ) {
    return "joined";
  }
  return embedded ?? "none";
}
