"use client";

import { useState } from "react";
import { GROUP_SENTENCE, pickSentence } from "@/rooms/domain/board-header";
import { everyoneIn, isEveryoneLit, toggleLit } from "@/rooms/domain/pick-line";
import type { RoomView } from "@/rooms/domain/room";
import { explainParticipantTotal, projectRoomMoney } from "@/rooms/domain/room-preview";
import { barRoom, clothesRoom, crowdedRoom } from "@/rooms/ui/board/example-rooms";
import { PeopleRail } from "@/rooms/ui/board/people-rail";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import type { ExampleSet } from "@/shared/ui/example";

function PeopleRailExample({
  view,
  lit,
  undoable = false,
  removingId,
  openGroupId = null,
}: {
  view: RoomView;
  lit?: readonly string[];
  undoable?: boolean;
  removingId?: string;
  openGroupId?: string | null;
}) {
  const { room } = view;
  const selfId = room.selfParticipantId;
  const faces = useRoomPeople(room);
  const [target, setTarget] = useState(lit ?? [selfId]);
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
        sentence={openGroupId === null ? pickSentence(room, target, faces.labels) : GROUP_SENTENCE}
        openGroupId={openGroupId}
        nudges={0}
        onUndo={undoable ? () => setTarget([selfId]) : null}
        onToggle={(participantId) => setTarget(toggleLit(room, target, participantId))}
        onToggleEveryone={() => setTarget(isEveryoneLit(room, target) ? [selfId] : everyoneIn(room))}
        onRemove={setRemoving}
        whenLanded={() => Promise.resolve()}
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
  source: "src/rooms/ui/board/people-rail.tsx",
  useWhen:
    "Use it for choosing the people who go on the next item tapped while showing what each person owes, and move to PeoplePicker when choosing people is the whole task.",
  examples: [
    { id: "alone", title: "Host alone", render: () => <PeopleRailExample view={aloneRoom} /> },
    { id: "two-people", title: "Two people", render: () => <PeopleRailExample view={clothesRoom} /> },
    { id: "four-people", title: "Four people, one done", render: () => <PeopleRailExample view={barRoom} /> },
    {
      id: "three-lit",
      title: "Three of four chosen",
      render: () => <PeopleRailExample view={barRoom} lit={["th", "berg", "duda"]} />,
    },
    {
      id: "undo",
      title: "With something to undo",
      render: () => <PeopleRailExample view={barRoom} lit={["th", "berg", "bia"]} undoable />,
    },
    {
      id: "everyone",
      title: "Everyone chosen",
      render: () => <PeopleRailExample view={barRoom} lit={["th", "berg", "bia", "duda"]} />,
    },
    { id: "nobody", title: "Nobody chosen", render: () => <PeopleRailExample view={barRoom} lit={[]} /> },
    {
      id: "open-group",
      title: "While a shared item is open",
      render: () => <PeopleRailExample view={barRoom} lit={["th", "bia", "duda"]} openGroupId="item-1" />,
    },
    {
      id: "open-group-out-of-sight",
      title: "An open item whose people were out of sight",
      render: () => <PeopleRailExample view={crowdedRoom} lit={["fernanda", "caio", "tati"]} openGroupId="item-3" />,
    },
    {
      id: "removing",
      title: "Someone on their way out",
      render: () => <PeopleRailExample view={barRoom} lit={["duda"]} removingId="duda" />,
    },
    {
      id: "nine-people",
      title: "Nine people, five chosen",
      render: () => <PeopleRailExample view={crowdedRoom} lit={["ana", "maria", "joao", "lu", "rafa-m"]} />,
    },
  ],
};
