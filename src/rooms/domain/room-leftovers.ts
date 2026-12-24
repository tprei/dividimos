import type { RoomSnapshot, RoomItem } from "@/rooms/domain/room";
import { capacityTicks } from "@/rooms/domain/room-preview";

interface RoomLeftoverItem {
  item: RoomItem;
  capacityTicks: number;
  leftoverTicks: number;
}

/** Items with capacity no active participant holds, in ordinal order, with the ticks still free. */
export function roomLeftoverItems(room: RoomSnapshot): RoomLeftoverItem[] {
  const active = new Set(
    room.participants.filter((participant) => !participant.removed).map((participant) => participant.id),
  );
  return [...room.items]
    .sort((a, b) => a.ordinal - b.ordinal)
    .flatMap((item) => {
      const heldTicks = room.claims
        .filter((claim) => claim.itemId === item.id && active.has(claim.participantId))
        .reduce((sum, claim) => sum + claim.ticks, 0);
      const capacity = capacityTicks(item);
      const leftoverTicks = capacity - heldTicks;
      return leftoverTicks > 0 ? [{ item, capacityTicks: capacity, leftoverTicks }] : [];
    });
}
