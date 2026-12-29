"use client";

import type { PickTarget } from "@/rooms/domain/pick-line";
import type { PickRow } from "@/rooms/domain/pick-rows";
import type { AssignmentItemShare, RoomItem } from "@/rooms/domain/room";
import type { RoomLine } from "@/rooms/domain/room-lines";
import { PickRowView } from "@/rooms/ui/board/pick-row";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";

export interface PickNudge {
  lineId: string | null;
  count: number;
}

export interface PickListProps {
  rows: readonly PickRow[];
  people: RoomPeople;
  target: PickTarget;
  selfId: string;
  readOnly: boolean;
  isHost: boolean;
  repeatLineId: string | null;
  nudge: PickNudge;
  onPick: (line: RoomLine) => void;
  onPickUnit: (line: RoomLine, item: RoomItem) => void;
  onTake: (line: RoomLine) => void;
  onRepeat: (line: RoomLine) => void;
  onToggleGroup: (itemId: string) => void;
  onSplit: (item: RoomItem, shares: AssignmentItemShare[]) => void;
  onSplitEnd: () => void;
  onLevel: (itemId: string) => void;
}

export function PickList({ rows, repeatLineId, nudge, ...shared }: PickListProps) {
  const showIcon = new Set(rows.map((row) => row.icon)).size > 1;
  return (
    <ul aria-label="Itens" className="isolate divide-y rounded-2xl border bg-card">
      {rows.map((row) => (
        <PickRowView
          key={row.key}
          {...shared}
          row={row}
          showIcon={showIcon}
          offersRepeat={repeatLineId === row.key && row.repeat !== null}
          nudges={nudge.lineId === row.key ? nudge.count : 0}
        />
      ))}
    </ul>
  );
}
