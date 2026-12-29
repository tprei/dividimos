"use client";

import { useState } from "react";
import type { PickTarget } from "@/rooms/domain/old-board/pick-line";
import type { RoomView } from "@/rooms/domain/room";
import { explainParticipantTotal, projectRoomMoney } from "@/rooms/domain/room-preview";
import { barRoom, clothesRoom, crowdedRoom } from "@/rooms/ui/board/example-rooms";
import { PeopleRail } from "@/rooms/ui/old-board/people-rail";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import type { ExampleSet } from "@/shared/ui/example";

function PeopleRailExample({ view, initialTarget, removingId }: {
  view: RoomView;
  initialTarget?: PickTarget;
  removingId?: string;
}) {
  const { room } = view;
  const selfId = room.selfParticipantId;
  const faces = useRoomPeople(room);
  const [target, setTarget] = useState<PickTarget>(initialTarget ?? { kind: "person", participantId: selfId });
  const [removing, setRemoving] = useState(removingId);
  const money = projectRoomMoney(room);
  if (!money.ok) return null;
  const people = faces.active.map((participant) => ({
    id: participant.id,
    label: faces.labels.get(participant.id) ?? participant.displayName,
    cents: money.value.byParticipant[participant.id].withFeeCents,
    done: participant.done,
    explanation: explainParticipantTotal(room, participant.id, money.value),
    removable: participant.id !== selfId,
    removing: participant.id === removing,
  }));
  return (
    <div className="-mx-4 border-b">
      <PeopleRail
        people={people}
        faces={faces}
        target={target}
        showEveryone={people.length > 1}
        onTarget={setTarget}
        onRemove={setRemoving}
      />
    </div>
  );
}

const aloneRoom: RoomView = {
  ...clothesRoom,
  room: {
    ...clothesRoom.room,
    participants: clothesRoom.room.participants.slice(0, 1),
    claims: clothesRoom.room.claims.filter(({ participantId }) => participantId === "th"),
  },
};

export const peopleRailExamples: ExampleSet = {
  slug: "people-rail",
  name: "PeopleRail",
  group: "shared",
  source: "src/rooms/ui/old-board/people-rail.tsx",
  useWhen:
    "Use it for choosing whose items the next taps mark while showing what each person owes, and move to PeoplePicker when several people can be chosen.",
  examples: [
    { id: "alone", title: "Host alone", render: () => <PeopleRailExample view={aloneRoom} /> },
    { id: "two-people", title: "Two people", render: () => <PeopleRailExample view={clothesRoom} /> },
    { id: "four-people", title: "Four people, one done", render: () => <PeopleRailExample view={barRoom} /> },
    {
      id: "everyone",
      title: "Everyone chosen",
      render: () => <PeopleRailExample view={barRoom} initialTarget={{ kind: "everyone" }} />,
    },
    {
      id: "removing",
      title: "Someone on their way out",
      render: () => (
        <PeopleRailExample view={barRoom} initialTarget={{ kind: "person", participantId: "duda" }} removingId="duda" />
      ),
    },
    { id: "nine-people", title: "Nine people", render: () => <PeopleRailExample view={crowdedRoom} /> },
  ],
};
