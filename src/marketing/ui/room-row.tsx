import { ItemIcon } from "@/expenses/ui/item-icon";
import type { PickTarget } from "@/rooms/domain/old-board/pick-line";
import type { PickRow } from "@/rooms/domain/old-board/pick-rows";
import type { RoomItem } from "@/rooms/domain/room";
import type { RoomLine } from "@/rooms/domain/room-lines";
import { rowActionName, rowOwners, targetSuffixes, unitName } from "@/rooms/ui/old-board/pick-names";
import { RoomFaces } from "@/rooms/ui/old-board/room-faces";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

const MOST_LARGE_UNITS = 3;

export interface RoomPicks {
  pick: (line: RoomLine) => void;
  pickUnit: (item: RoomItem) => void;
}

interface RoomRowProps {
  row: PickRow;
  people: RoomPeople;
  selfId: string;
  picks: RoomPicks;
}

function Units({ row, people, selfId, picks }: RoomRowProps & { row: Extract<PickRow, { kind: "units" }> }) {
  const small = row.units.length > MOST_LARGE_UNITS;
  return (
    <span data-faces className="-mx-1 flex min-w-0 flex-wrap justify-end">
      {row.units.map((unit, index) => (
        <button
          key={unit.item.id}
          type="button"
          data-tap={`${row.icon}-${index + 1}`}
          aria-label={unitName(row, index, people, selfId)}
          aria-pressed={unit.held}
          onClick={() => picks.pickUnit(unit.item)}
          className={cn(
            "relative z-10 flex h-11 items-center justify-center rounded-full px-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            small ? "min-w-11" : "min-w-12",
          )}
        >
          <RoomFaces group={unit.holders} people={people} size={small ? "small-unit" : "unit"} />
        </button>
      ))}
    </span>
  );
}

export function RoomRow({ row, people, selfId, picks }: RoomRowProps) {
  const target: PickTarget = { kind: "person", participantId: selfId };
  const share = row.kind === "single" ? row.share : null;
  return (
    <li className={cn("relative transition-colors motion-reduce:transition-none", row.held && "bg-primary-tint")}>
      <button
        type="button"
        data-tap={row.icon}
        aria-label={`${rowActionName(row, target, targetSuffixes(target, people, selfId))}. ${rowOwners(row, people, selfId)}`}
        aria-pressed={row.kind === "single" ? row.held : undefined}
        onClick={() => picks.pick(row.line)}
        className="absolute inset-0 outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset active:bg-primary-tint"
      />
      <div className="pointer-events-none flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 [&_button]:pointer-events-auto">
        <ItemIcon icon={row.icon} loading="eager" />
        <div className={cn("min-w-0 flex-1 py-0.5", row.kind === "single" ? "basis-28" : "basis-24")}>
          <p className="leading-5 font-semibold wrap-break-word">{row.description}</p>
          <p className="flex flex-wrap gap-x-2 text-sm text-muted-foreground">
            <span className="whitespace-nowrap">
              {row.quantityLabel !== null && `${row.quantityLabel} × `}
              <Money cents={row.unitPriceCents} size="sm" className="font-normal tracking-normal" />
            </span>
            {share && (
              <span>
                você <Money cents={share.cents} size="sm" className="font-bold text-foreground" />
              </span>
            )}
          </p>
        </div>
        <div className="ml-auto flex min-h-11 min-w-0 items-center">
          {row.kind === "units" ? (
            <Units row={row} people={people} selfId={selfId} picks={picks} />
          ) : (
            <span data-faces className="flex">
              <RoomFaces group={row.holders} people={people} size="row" />
            </span>
          )}
        </div>
      </div>
    </li>
  );
}
