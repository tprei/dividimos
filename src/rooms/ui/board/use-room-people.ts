import { useMemo } from "react";
import type { ComputedAmountPerson } from "@/expenses/ui/division/computed-amount";
import { displayNames } from "@/people/domain/display-name";
import type { RoomSnapshot } from "@/rooms/domain/room";
import { activeParticipants } from "@/rooms/domain/room-payers";

/** The people still in the room, with the names the viewer sees. */
export function useRoomPeople({ participants, selfParticipantId }: RoomSnapshot) {
  return useMemo(() => {
    const active = activeParticipants({ participants });
    const labels = displayNames(
      active.map((person) => ({ ...person, name: person.displayName })),
      { style: "short", viewerId: selfParticipantId },
    );
    const byId = new Map<string, ComputedAmountPerson>(
      active.map((person) => {
        const isViewer = person.id === selfParticipantId;
        const displayName = isViewer ? person.displayName : (labels.get(person.id) ?? person.displayName);
        return [
          person.id,
          { displayName, avatarUrl: person.avatarUrl, isGuest: person.isGuest && !person.erased, isViewer },
        ];
      }),
    );
    return { active, labels, byId };
  }, [participants, selfParticipantId]);
}

export type RoomPeople = ReturnType<typeof useRoomPeople>;
