import type { RoomParticipant, RoomView } from "@/rooms/domain/room";

/** The host is always the first person added to a room. */
export function isRoomHost(participant: Pick<RoomParticipant, "ordinal">): boolean {
  return participant.ordinal === 0;
}

export function canInviteToRoom(view: RoomView): boolean {
  return view.role === "host" && view.room.status === "open";
}

/** A closed room can still be corrected by its host. Everyone else can only change an open one. */
export function canEditRoom(view: RoomView): boolean {
  return view.room.status === "open" || (view.role === "host" && view.room.status === "closed");
}

export function canEditItemsOf(view: RoomView, participantId: string): boolean {
  if (view.role === "participant" && participantId !== view.room.selfParticipantId) return false;
  return canEditRoom(view);
}
