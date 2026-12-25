import type { RoomFinalizationParticipant, RoomSnapshot } from "@/rooms/domain/room";
import { activeParticipants } from "@/rooms/domain/room-payers";

export function joinedByRecording(input: {
  room: Pick<RoomSnapshot, "participants" | "selfParticipantId">;
  routes: readonly RoomFinalizationParticipant[];
  acceptedIds: readonly string[];
}): string[] {
  const { room, routes, acceptedIds } = input;
  const userIds = new Map(routes.map(({ roomParticipantId, userId }) => [roomParticipantId, userId]));
  return activeParticipants(room)
    .filter(({ id }) => {
      const userId = userIds.get(id) ?? null;
      return userId !== null && id !== room.selfParticipantId && !acceptedIds.includes(userId);
    })
    .map(({ displayName }) => displayName);
}
