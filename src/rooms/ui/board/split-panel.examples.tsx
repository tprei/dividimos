"use client";

import { useState } from "react";
import { applyItemEdits, itemShares } from "@/rooms/domain/item-edits";
import { pickRows } from "@/rooms/domain/pick-rows";
import type { RoomView } from "@/rooms/domain/room";
import { projectRoomMoney } from "@/rooms/domain/room-preview";
import { barRoom, clothesRoom, crowdedRoom, withUnevenSplit } from "@/rooms/ui/board/example-rooms";
import { SplitPanel } from "@/rooms/ui/board/split-panel";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import type { ExampleSet } from "@/shared/ui/example";

function withOnly(view: RoomView, itemId: string, people: readonly string[]): RoomView {
  const changes = Object.fromEntries(
    itemShares(view.room, itemId).map(({ participantId }) => [participantId, people.includes(participantId)]),
  );
  return applyItemEdits(view, { [itemId]: { kind: "members", changes } });
}

function SplitPanelExample({ initialView, itemId }: { initialView: RoomView; itemId: string }) {
  const [view, setView] = useState(initialView);
  const people = useRoomPeople(view.room);
  const selfId = view.room.selfParticipantId;
  const money = projectRoomMoney(view.room);
  if (!money.ok) return null;
  const row = pickRows(view, money.value, [selfId], itemId).find(({ key }) => key === itemId);
  if (row?.kind !== "single" || row.group?.kind !== "open") return null;
  return (
    <div className="rounded-2xl border bg-card pt-1 pb-2">
      <SplitPanel
        item={row.item}
        state={row.group}
        people={people}
        selfId={selfId}
        onSplit={(shares) =>
          setView((current) => applyItemEdits(current, { [itemId]: { kind: "split", shares, revision: 1 } }))
        }
        onSplitEnd={() => undefined}
        onLevel={() => setView((current) => applyItemEdits(current, { [itemId]: { kind: "members", changes: {} } }))}
      />
    </div>
  );
}

export const splitPanelExamples: ExampleSet = {
  slug: "split-panel",
  name: "SplitPanel",
  group: "shared",
  source: "src/rooms/ui/board/split-panel.tsx",
  useWhen:
    "Use it inside a room item to give people different parts of it, and move to ItemDivisionEditor when the item belongs to a new bill.",
  examples: [
    {
      id: "two-people",
      title: "Two people, equal parts",
      render: () => <SplitPanelExample initialView={clothesRoom} itemId="item-1" />,
    },
    {
      id: "two-people-uneven",
      title: "Two people, uneven",
      render: () => (
        <SplitPanelExample
          initialView={withUnevenSplit(clothesRoom, "item-1", { th: 13, berg: 7 })}
          itemId="item-1"
        />
      ),
    },
    {
      id: "three-people",
      title: "Three people, equal parts",
      render: () => <SplitPanelExample initialView={barRoom} itemId="item-1" />,
    },
    {
      id: "three-people-uneven",
      title: "Three people, uneven",
      render: () => (
        <SplitPanelExample
          initialView={withUnevenSplit(barRoom, "item-1", { th: 9, bia: 1, duda: 2 })}
          itemId="item-1"
        />
      ),
    },
    {
      id: "nine-people",
      title: "Nine people",
      render: () => <SplitPanelExample initialView={crowdedRoom} itemId="item-8" />,
    },
    {
      id: "one-left",
      title: "One person left",
      render: () => <SplitPanelExample initialView={withOnly(barRoom, "item-1", ["th"])} itemId="item-1" />,
    },
    {
      id: "nobody-left",
      title: "Nobody left",
      render: () => <SplitPanelExample initialView={withOnly(barRoom, "item-1", [])} itemId="item-1" />,
    },
  ],
};
