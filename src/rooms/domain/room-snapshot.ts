import { displayNames } from "@/people/domain/display-name";
import type { AssignmentItemShare, RoomItem, RoomParticipant, RoomSnapshot } from "@/rooms/domain/room";
import { projectRoomMoney } from "@/rooms/domain/room-preview";

export function roomItem(room: RoomSnapshot, itemId: string): RoomItem {
  const item = room.items.find((candidate) => candidate.id === itemId);
  if (!item) throw new Error(`Item ${itemId} is missing from the room snapshot`);
  return item;
}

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

export function namesFor(labels: ReadonlyMap<string, string>, ids: readonly string[]): string[] {
  return ids.flatMap((id) => {
    const name = labels.get(id);
    return name === undefined ? [] : [name];
  });
}

export function remainingTicksFor(room: RoomSnapshot, itemId: string): number {
  const projection = projectRoomMoney(room);
  return projection.ok ? projection.value.byItem[itemId].remainingTicks : 0;
}

export function savedShares(room: RoomSnapshot, itemId: string): AssignmentItemShare[] {
  return room.claims
    .filter((claim) => claim.itemId === itemId && claim.ticks > 0)
    .map(({ participantId, ticks }) => ({ participantId, ticks }));
}
