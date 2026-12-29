import type { RoomSnapshot } from "@/rooms/domain/room";
import { explainParticipantTotal, type RoomMoneyProjection } from "@/rooms/domain/room-preview";
import type { RailPerson } from "@/rooms/ui/board/people-rail";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";

export function railPeople(
  room: RoomSnapshot,
  money: RoomMoneyProjection,
  people: RoomPeople,
  removingIds: readonly string[] = [],
): RailPerson[] {
  return people.active.map((person) => ({
    id: person.id,
    label: people.labels.get(person.id) ?? person.displayName,
    cents: money.byParticipant[person.id].withFeeCents,
    done: person.done,
    explanation: explainParticipantTotal(room, person.id, money),
    removable: room.status === "open" && person.id !== room.selfParticipantId,
    removing: removingIds.includes(person.id),
  }));
}
