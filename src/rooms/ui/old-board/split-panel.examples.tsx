"use client";

import { useState } from "react";
import { applyItemEdits } from "@/rooms/domain/item-edits";
import { pickRows } from "@/rooms/domain/old-board/pick-rows";
import type { RoomView } from "@/rooms/domain/room";
import { projectRoomMoney } from "@/rooms/domain/room-preview";
import { barRoom, clothesRoom, withUnevenSplit } from "@/rooms/ui/board/example-rooms";
import { SplitPanel } from "@/rooms/ui/old-board/split-panel";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import type { ExampleSet } from "@/shared/ui/example";

function SplitPanelExample({ initialView, itemId, initiallySaved = false }: {
  initialView: RoomView;
  itemId: string;
  initiallySaved?: boolean;
}) {
  const [view, setView] = useState(initialView);
  const [saved, setSaved] = useState(initiallySaved);
  const people = useRoomPeople(view.room);
  const selfId = view.room.selfParticipantId;
  const money = projectRoomMoney(view.room);
  if (!money.ok) return null;
  const row = pickRows(view, money.value, { kind: "person", participantId: selfId }).find(({ key }) => key === itemId);
  if (row?.kind !== "single" || row.split === null) return null;
  return (
    <div className="rounded-2xl border bg-card pt-3">
      <SplitPanel
        item={row.item}
        state={row.split}
        people={people}
        selfId={selfId}
        saved={saved}
        onSplit={(shares) => {
          setView((current) => applyItemEdits(current, { [itemId]: { kind: "split", shares, revision: 1 } }));
          setSaved(true);
        }}
        onLevel={() => {
          setView((current) => applyItemEdits(current, { [itemId]: { kind: "members", changes: {} } }));
          setSaved(true);
        }}
      />
    </div>
  );
}

export const splitPanelExamples: ExampleSet = {
  slug: "split-panel",
  name: "SplitPanel",
  group: "shared",
  source: "src/rooms/ui/old-board/split-panel.tsx",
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
      title: "Two people, uneven and saved",
      render: () => (
        <SplitPanelExample
          initialView={withUnevenSplit(clothesRoom, "item-1", { th: 13, berg: 7 })}
          itemId="item-1"
          initiallySaved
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
      title: "Three people, uneven and still saving",
      render: () => (
        <SplitPanelExample
          initialView={withUnevenSplit(barRoom, "item-1", { th: 9, bia: 1, duda: 2 })}
          itemId="item-1"
        />
      ),
    },
    {
      id: "three-people-saved",
      title: "Three people, uneven and saved",
      render: () => (
        <SplitPanelExample
          initialView={withUnevenSplit(barRoom, "item-1", { th: 2, bia: 1, duda: 1 })}
          itemId="item-1"
          initiallySaved
        />
      ),
    },
  ],
};
