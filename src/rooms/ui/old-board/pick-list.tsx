"use client";

import type { PickTarget } from "@/rooms/domain/old-board/pick-line";
import type { PickRow } from "@/rooms/domain/old-board/pick-rows";
import type { AssignmentItemShare, RoomItem } from "@/rooms/domain/room";
import type { RoomLine } from "@/rooms/domain/room-lines";
import { PickRowView } from "@/rooms/ui/old-board/pick-row";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";

export interface PickListProps {
  rows: readonly PickRow[];
  people: RoomPeople;
  target: PickTarget;
  selfId: string;
  readOnly: boolean;
  openSplitId: string | null;
  splitSaved: boolean;
  onPick: (line: RoomLine) => void;
  onPickUnit: (item: RoomItem) => void;
  onStep: (item: RoomItem, step: 1 | -1) => void;
  onToggleSplit: (itemId: string) => void;
  onSplit: (item: RoomItem, shares: AssignmentItemShare[]) => void;
  onLevel: (itemId: string) => void;
}

export function PickList({ rows, openSplitId, ...shared }: PickListProps) {
  const showIcon = new Set(rows.map((row) => row.icon)).size > 1;
  return (
    <ul aria-label="Itens" className="isolate divide-y rounded-2xl border bg-card">
      {rows.map((row) => (
        <PickRowView key={row.key} {...shared} row={row} showIcon={showIcon} splitOpen={openSplitId === row.key} />
      ))}
    </ul>
  );
}
