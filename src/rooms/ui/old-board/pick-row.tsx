"use client";

import { SlidersHorizontal } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { ItemIcon } from "@/expenses/ui/item-icon";
import type { PickRow, RowShare } from "@/rooms/domain/old-board/pick-rows";
import type { RoomItem } from "@/rooms/domain/room";
import { lineItems } from "@/rooms/domain/room-lines";
import type { PickListProps } from "@/rooms/ui/old-board/pick-list";
import { rowActionName, rowOwners, targetSuffixes, unitName } from "@/rooms/ui/old-board/pick-names";
import { RoomFaces } from "@/rooms/ui/old-board/room-faces";
import { SplitPanel } from "@/rooms/ui/old-board/split-panel";
import { TallyRowControls, TallyStrip } from "@/rooms/ui/old-board/tally-row-controls";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

type RowOf<Kind extends PickRow["kind"]> = Extract<PickRow, { kind: Kind }>;

export interface PickRowViewProps extends Omit<PickListProps, "rows" | "openSplitId"> {
  row: PickRow;
  showIcon: boolean;
  splitOpen: boolean;
}

const MOST_LARGE_UNITS = 3;

function textRoom(row: PickRow): string {
  if (row.kind !== "single") return "basis-24";
  const oneCircle = row.split === null && (row.holders.everyone || row.holders.faces.length < 2);
  return oneCircle ? "basis-[min-content]" : "basis-28";
}

/** A tap can remove the very control that had focus, so focus goes to the row's own button. */
function useFocusKeptInRow() {
  const mainRef = useRef<HTMLButtonElement>(null);
  const tapped = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!tapped.current || tapped.current.isConnected) return;
    tapped.current = null;
    if (document.activeElement === document.body) mainRef.current?.focus();
  });
  return {
    mainRef,
    rememberTap: (event: { target: EventTarget }) => {
      tapped.current = event.target instanceof Element ? event.target.closest("button") : null;
    },
  };
}

function ShareText({ share, people, selfId }: { share: RowShare; people: RoomPeople; selfId: string }) {
  const amount = <Money cents={share.cents} size="sm" className="font-bold text-foreground" />;
  if (share.participantId === null) return <span>{amount} cada</span>;
  const label = share.participantId === selfId ? "você" : people.labels.get(share.participantId);
  return (
    <span className="min-w-0 wrap-anywhere">
      {label} {amount}
    </span>
  );
}

function SingleEnd({ row, people, open, panelId, onToggle }: {
  row: RowOf<"single">;
  people: RoomPeople;
  open: boolean;
  panelId: string;
  onToggle: (() => void) | null;
}) {
  return (
    <>
      {onToggle && row.split && (
        <button
          type="button"
          aria-label={`Dividir ${row.description} em partes diferentes`}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={onToggle}
          className="group/split relative z-10 -ml-4 flex size-11 shrink-0 items-center justify-center text-muted-foreground outline-none hover:text-foreground aria-expanded:text-foreground"
        >
          <span className="flex size-9 items-center justify-center rounded-full transition-colors group-hover/split:bg-muted group-focus-visible/split:ring-3 group-focus-visible/split:ring-ring/50 group-aria-expanded/split:bg-muted">
            <SlidersHorizontal aria-hidden="true" className="size-4.5" />
          </span>
        </button>
      )}
      <RoomFaces group={row.holders} people={people} size="row" />
    </>
  );
}

function UnitsEnd({ row, people, selfId, onPickUnit }: {
  row: RowOf<"units">;
  people: RoomPeople;
  selfId: string;
  onPickUnit: ((item: RoomItem) => void) | null;
}) {
  if (row.together) {
    return (
      <span aria-hidden="true" className="flex items-center gap-2 text-sm text-muted-foreground">
        {row.units.length} ×
        <RoomFaces group={row.together} people={people} size="row" />
      </span>
    );
  }
  const small = row.units.length > MOST_LARGE_UNITS;
  const box = cn("flex h-11 items-center justify-center rounded-full px-1", small ? "min-w-11" : "min-w-12");
  return (
    <span className="-mx-1 flex min-w-0 flex-wrap justify-end">
      {row.units.map((unit, index) => {
        const faces = <RoomFaces group={unit.holders} people={people} size={small ? "small-unit" : "unit"} />;
        if (!onPickUnit) {
          return (
            <span key={unit.item.id} className={box}>
              {faces}
            </span>
          );
        }
        return (
          <button
            key={unit.item.id}
            type="button"
            aria-label={unitName(row, index, people, selfId)}
            aria-pressed={unit.held}
            onClick={() => onPickUnit(unit.item)}
            className={cn(box, "relative z-10 outline-none focus-visible:ring-3 focus-visible:ring-ring/50")}
          >
            {faces}
          </button>
        );
      })}
    </span>
  );
}

export function PickRowView({
  row,
  people,
  target,
  selfId,
  readOnly,
  showIcon,
  splitOpen,
  splitSaved,
  onPick,
  onPickUnit,
  onStep,
  onToggleSplit,
  onSplit,
  onLevel,
}: PickRowViewProps) {
  const ownersId = useId();
  const panelId = useId();
  const { mainRef, rememberTap } = useFocusKeptInRow();
  const suffixes = targetSuffixes(target, people, selfId);
  const open = splitOpen && !readOnly && row.kind === "single" && row.split !== null;
  return (
    <li
      onClickCapture={rememberTap}
      className={cn(
        "group/row relative transition-colors first:rounded-t-2xl last:rounded-b-2xl motion-reduce:transition-none",
        row.held && "bg-primary-tint",
      )}
    >
      <div className="relative">
        {!readOnly && (
          <button
            ref={mainRef}
            data-room-items={lineItems(row.line).map((item) => item.id).join(" ")}
            type="button"
            aria-label={rowActionName(row, target, suffixes)}
            aria-pressed={row.kind === "single" ? row.held : undefined}
            aria-describedby={ownersId}
            onClick={() => onPick(row.line)}
            className={cn(
              "absolute inset-0 outline-none group-first/row:rounded-t-2xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-primary-tint",
              !open && "group-last/row:rounded-b-2xl",
            )}
          />
        )}
        <div className="pointer-events-none flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 [&_button]:pointer-events-auto">
          {showIcon && <ItemIcon icon={row.icon} />}
          <div className={cn("min-w-0 flex-1 py-0.5", textRoom(row))}>
            <p className="leading-5 font-semibold wrap-break-word">{row.description}</p>
            <p className="flex flex-wrap gap-x-2 text-sm text-muted-foreground">
              <span className="whitespace-nowrap">
                {row.quantityLabel !== null && `${row.quantityLabel} × `}
                <Money cents={row.unitPriceCents} size="sm" className="font-normal tracking-normal" />
              </span>
              {row.kind === "single" && row.share && !open && (
                <ShareText share={row.share} people={people} selfId={selfId} />
              )}
              {row.freeCents > 0 && (
                <span className="min-w-0 text-warning-text">
                  falta <Money cents={row.freeCents} size="sm" className="font-bold text-warning-text" />
                </span>
              )}
            </p>
            <p id={ownersId} className="sr-only">
              {rowOwners(row, people, selfId)}
            </p>
          </div>
          <div className="ml-auto flex min-h-11 min-w-0 items-center">
            {row.kind === "single" && (
              <SingleEnd
                row={row}
                people={people}
                open={open}
                panelId={panelId}
                onToggle={readOnly ? null : () => onToggleSplit(row.item.id)}
              />
            )}
            {row.kind === "units" && (
              <UnitsEnd row={row} people={people} selfId={selfId} onPickUnit={readOnly ? null : onPickUnit} />
            )}
            {row.kind === "tally" && (
              <TallyRowControls
                row={row}
                target={target}
                people={people}
                suffix={suffixes.remove}
                readOnly={readOnly}
                onStep={(step) => onStep(row.item, step)}
              />
            )}
          </div>
        </div>
        {row.kind === "tally" && <TallyStrip row={row} people={people} showIcon={showIcon} />}
      </div>
      {open && row.split && (
        <div id={panelId}>
          <SplitPanel
            item={row.item}
            state={row.split}
            people={people}
            selfId={selfId}
            saved={splitSaved}
            onSplit={(shares) => onSplit(row.item, shares)}
            onLevel={() => onLevel(row.item.id)}
          />
        </div>
      )}
    </li>
  );
}
