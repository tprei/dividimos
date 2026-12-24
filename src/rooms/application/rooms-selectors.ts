import type { AssignmentRoomAccess, AssignmentRoomSummary } from "@/rooms/domain/room";
import type { AppState } from "@/store/app-store";

export function selectAssignmentRoomSummary(
  state: AppState,
  roomId: string,
): AssignmentRoomSummary | null {
  return state.assignmentRoomSummaries[roomId] ?? null;
}

export function selectAssignmentRoomAccess(
  state: AppState,
  summary: AssignmentRoomSummary,
  meId: string | null,
  embedded: AssignmentRoomAccess | undefined,
): AssignmentRoomAccess {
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
