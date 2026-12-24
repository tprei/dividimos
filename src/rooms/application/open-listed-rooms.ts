import type { SealedRoomSummary } from "@/rooms/infrastructure/sealed-room-wire";
import { openListedRoomSummary } from "@/rooms/application/open-room-summary";
import type { AssignmentRoomSummary, OpenAssignmentRoom } from "@/rooms/domain/room";

/** One opener per response: a room id repeated in the rows is opened once. */
function responseRoomOpener(): (wire: SealedRoomSummary) => Promise<AssignmentRoomSummary> {
  const opened = new Map<string, Promise<AssignmentRoomSummary>>();
  return (wire) => {
    const cached = opened.get(wire.id);
    if (cached !== undefined) return cached;
    const room = openListedRoomSummary(wire);
    opened.set(wire.id, room);
    return room;
  };
}

export function openListedSummaries(rows: readonly SealedRoomSummary[]): Promise<AssignmentRoomSummary[]> {
  const openRoom = responseRoomOpener();
  return Promise.all(rows.map((row) => openRoom(row)));
}

export function openListedRooms(
  rows: readonly (SealedRoomSummary & { joined: boolean })[],
): Promise<OpenAssignmentRoom[]> {
  const openRoom = responseRoomOpener();
  return Promise.all(rows.map(async (row) => ({ ...(await openRoom(row)), joined: row.joined })));
}
