"use client";

import { useState } from "react";
import { applyItemEdits, itemShares, type ItemEdit } from "@/rooms/domain/item-edits";
import { pickLine, pickUnit, repeatOnLine, takeFromTally, type Pick, type PickTarget } from "@/rooms/domain/pick-line";
import { pickRows } from "@/rooms/domain/pick-rows";
import type { RoomView } from "@/rooms/domain/room";
import { lineItems, type RoomLine } from "@/rooms/domain/room-lines";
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
import { PickList, type PickNudge } from "@/rooms/ui/board/pick-list";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";
import type { ExampleSet } from "@/shared/ui/example";

function PickListExample({
  initialView,
  target,
  readOnly = false,
  initialGroupId = null,
  initialRepeatId = null,
}: {
  initialView: RoomView;
  target?: PickTarget;
  readOnly?: boolean;
  initialGroupId?: string | null;
  initialRepeatId?: string | null;
}) {
  const [view, setView] = useState(initialView);
  const [openGroupId, setOpenGroupId] = useState(initialGroupId);
  const [repeatLineId, setRepeatLineId] = useState(initialRepeatId);
  const [nudge, setNudge] = useState<PickNudge>({ lineId: null, count: 0 });
  const people = useRoomPeople(view.room);
  const selfId = view.room.selfParticipantId;
  const lit =
    openGroupId === null
      ? (target ?? [selfId])
      : itemShares(view.room, openGroupId).map(({ participantId }) => participantId);
  const isHost = view.role === "host";
  const money = projectRoomMoney(view.room);
  if (!money.ok) return null;

  function edit(itemId: string, change: ItemEdit) {
    setView((current) => applyItemEdits(current, { [itemId]: change }));
  }

  function apply(line: RoomLine, pick: Pick) {
    const [{ id }] = lineItems(line);
    setOpenGroupId(null);
    setRepeatLineId(isHost && pick.kind === "change" && pick.adds ? id : null);
    if (pick.kind === "change") pick.changes.forEach((change) => edit(change.itemId, change.edit));
    else setNudge(({ count }) => ({ lineId: id, count: count + 1 }));
  }

  return (
    <PickList
      rows={pickRows(view, money.value, lit, openGroupId)}
      people={people}
      target={lit}
      selfId={selfId}
      readOnly={readOnly}
      isHost={isHost}
      repeatLineId={repeatLineId}
      nudge={nudge}
      onPick={(line) => apply(line, pickLine(view, line, lit))}
      onPickUnit={(line, item) => apply(line, pickUnit(view, item, lit))}
      onTake={(line) => apply(line, takeFromTally(view.room, lineItems(line)[0], lit))}
      onRepeat={(line) => apply(line, repeatOnLine(view, line, lit))}
      onToggleGroup={(itemId) => {
        setRepeatLineId(null);
        setOpenGroupId((current) => (current === itemId ? null : itemId));
      }}
      onSplit={(item, shares) => edit(item.id, { kind: "split", shares, revision: item.revision })}
      onSplitEnd={() => undefined}
      onLevel={(itemId) => edit(itemId, { kind: "members", changes: {} })}
    />
  );
}

export const pickListExamples: ExampleSet = {
  slug: "pick-list",
  name: "PickList",
  group: "shared",
  source: "src/rooms/ui/board/pick-list.tsx",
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
      render: () => <PickListExample initialView={barRoom} target={["duda"]} />,
    },
    {
      id: "two-lit",
      title: "Picking for two people",
      render: () => <PickListExample initialView={barRoom} target={["th", "berg"]} />,
    },
    {
      id: "everyone",
      title: "Picking for everyone",
      render: () => <PickListExample initialView={barRoom} target={["th", "berg", "bia", "duda"]} />,
    },
    {
      id: "nobody",
      title: "Nobody chosen",
      render: () => <PickListExample initialView={barRoom} target={[]} />,
    },
    {
      id: "repeat",
      title: "Same people for the rest of the line",
      render: () => <PickListExample initialView={barRoom} target={["th", "berg"]} initialRepeatId="item-2" />,
    },
    {
      id: "slider-open",
      title: "A group of two open",
      render: () => (
        <PickListExample
          initialView={withUnevenSplit(clothesRoom, "item-1", { th: 13, berg: 7 })}
          initialGroupId="item-1"
        />
      ),
    },
    {
      id: "uneven-open",
      title: "A group of three open, uneven",
      render: () => (
        <PickListExample
          initialView={withUnevenSplit(barRoom, "item-1", { th: 2, bia: 1, duda: 1 })}
          initialGroupId="item-1"
        />
      ),
    },
    {
      id: "units-split-open",
      title: "One of three groups on the same line open",
      render: () => <PickListExample initialView={hotPotRoom} initialGroupId="item-11" />,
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
