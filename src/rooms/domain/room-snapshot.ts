import { displayNames } from "@/people/domain/display-name";
import type { RoomParticipant, RoomSnapshot } from "@/rooms/domain/room";
import { projectRoomMoney } from "@/rooms/domain/room-preview";

export function activeParticipants(room: RoomSnapshot): RoomParticipant[] {
  return room.participants
    .filter((participant) => !participant.removed)
    .sort((a, b) => a.ordinal - b.ordinal);
}

export function participantNames(room: RoomSnapshot): Map<string, string> {
  const active = room.participants
    .filter((participant) => !participant.removed)
    .map((participant) => ({ ...participant, name: participant.displayName }));
  return displayNames(active, { style: "short", viewerId: room.selfParticipantId });
}

export function remainingTicksFor(room: RoomSnapshot, itemId: string): number {
  const projection = projectRoomMoney(room);
  return projection.ok ? projection.value.byItem[itemId].remainingTicks : 0;
}
