"use client";

import { useState } from "react";
import { applyItemEdits, type ItemEdit } from "@/rooms/domain/item-edits";
import { pickLine, pickUnit, stepTally, type Pick, type PickTarget } from "@/rooms/domain/old-board/pick-line";
import { pickRows } from "@/rooms/domain/old-board/pick-rows";
import type { RoomView } from "@/rooms/domain/room";
import { projectRoomMoney } from "@/rooms/domain/room-preview";
import {
  asGuest,
  barRoom,
  clothesRoom,
  crowdedRoom,
  hotPotRoom,
  partlyOwnedRoom,
  settledBarRoom,
  withUnevenSplit,
} from "@/rooms/ui/board/example-rooms";
import { PickList } from "@/rooms/ui/old-board/pick-list";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import type { ExampleSet } from "@/shared/ui/example";

const EVERYONE: PickTarget = { kind: "everyone" };

function PickListExample({ initialView, target, readOnly = false, initialSplitId = null }: {
  initialView: RoomView;
  target?: PickTarget;
  readOnly?: boolean;
  initialSplitId?: string | null;
}) {
  const [view, setView] = useState(initialView);
  const [openSplitId, setOpenSplitId] = useState(initialSplitId);
  const [savedId, setSavedId] = useState<string | null>(null);
  const people = useRoomPeople(view.room);
  const selfId = view.room.selfParticipantId;
  const chosen = target ?? { kind: "person", participantId: selfId };
  const money = projectRoomMoney(view.room);
  if (!money.ok) return null;

  function edit(itemId: string, change: ItemEdit) {
    setView((current) => applyItemEdits(current, { [itemId]: change }));
  }

  function apply(pick: Pick) {
    if (pick.kind === "change") pick.changes.forEach((change) => edit(change.itemId, change.edit));
  }

  function step(...[item, direction]: Parameters<React.ComponentProps<typeof PickList>["onStep"]>) {
    if (chosen.kind === "person") apply(stepTally(view, item, chosen.participantId, direction));
  }

  return (
    <PickList
      rows={pickRows(view, money.value, chosen)}
      people={people}
      target={chosen}
      selfId={selfId}
      readOnly={readOnly}
      openSplitId={openSplitId}
      splitSaved={savedId !== null && savedId === openSplitId}
      onPick={(line) => apply(pickLine(view, line, chosen))}
      onPickUnit={(item) => apply(pickUnit(view, item, chosen))}
      onStep={step}
      onToggleSplit={(itemId) => {
        setSavedId(null);
        setOpenSplitId((current) => (current === itemId ? null : itemId));
      }}
      onSplit={(item, shares) => {
        edit(item.id, { kind: "split", shares, revision: item.revision });
        setSavedId(item.id);
      }}
      onLevel={(itemId) => {
        edit(itemId, { kind: "members", changes: {} });
        setSavedId(itemId);
      }}
    />
  );
}

export const pickListExamples: ExampleSet = {
  slug: "pick-list",
  name: "PickList",
  group: "shared",
  source: "src/rooms/ui/old-board/pick-list.tsx",
  useWhen: "Use it for saying who had each receipt item with one tap, and move to ListRow when a row opens something.",
  examples: [
    {
      id: "one-unit-items",
      title: "One of each, no icons",
      render: () => <PickListExample initialView={clothesRoom} />,
    },
    {
      id: "one-unit-items-guest",
      title: "The same list for a guest",
      render: () => <PickListExample initialView={asGuest(clothesRoom, "berg")} />,
    },
    {
      id: "units-alike",
      title: "Three units shared by the same people",
      render: () => <PickListExample initialView={hotPotRoom} />,
    },
    {
      id: "all-kinds",
      title: "One item, units and a count",
      render: () => <PickListExample initialView={barRoom} />,
    },
    {
      id: "all-kinds-other-person",
      title: "Picking for someone else",
      render: () => <PickListExample initialView={barRoom} target={{ kind: "person", participantId: "duda" }} />,
    },
    {
      id: "everyone",
      title: "Picking for everyone",
      render: () => <PickListExample initialView={barRoom} target={EVERYONE} />,
    },
    {
      id: "slider-open",
      title: "Two people adjusting their parts",
      render: () => (
        <PickListExample
          initialView={withUnevenSplit(clothesRoom, "item-1", { th: 13, berg: 7 })}
          initialSplitId="item-1"
        />
      ),
    },
    {
      id: "uneven-open",
      title: "An uneven split open for adjusting",
      render: () => (
        <PickListExample
          initialView={withUnevenSplit(barRoom, "item-1", { th: 2, bia: 1, duda: 1 })}
          initialSplitId="item-1"
        />
      ),
    },
    {
      id: "long-name-six-units",
      title: "Long name with six units",
      render: () => <PickListExample initialView={crowdedRoom} />,
    },
    {
      id: "partly-owned",
      title: "Items with a part nobody owns",
      render: () => <PickListExample initialView={partlyOwnedRoom} />,
    },
    {
      id: "read-only",
      title: "Closed room for a guest",
      render: () => <PickListExample initialView={asGuest(settledBarRoom, "berg")} readOnly />,
    },
  ],
};
