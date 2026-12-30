"use client";

import { useId, useLayoutEffect, useRef } from "react";
import { ItemIcon } from "@/expenses/ui/item-icon";
import type { GroupState, PickRow } from "@/rooms/domain/pick-rows";
import type { RoomItem } from "@/rooms/domain/room";
import { lineItems } from "@/rooms/domain/room-lines";
import { GroupPanel, openGroupIn } from "@/rooms/ui/board/group-panel";
import { OwnPriceText } from "@/rooms/ui/board/own-price-text";
import type { PickListProps } from "@/rooms/ui/board/pick-list";
import { groupName, repeatText, rowActionName, rowOwners, targetNames, unitName } from "@/rooms/ui/board/pick-names";
import { TallyRowControls, TallyStrip } from "@/rooms/ui/board/tally-row-controls";
import { UnitSpot, type SpotTap } from "@/rooms/ui/board/unit-spot";
import { useNudge } from "@/rooms/ui/board/use-nudge";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

export interface PickRowViewProps extends Omit<PickListProps, "rows" | "repeatLineId" | "nudge"> {
  row: PickRow;
  showIcon: boolean;
  offersRepeat: boolean;
  nudges: number;
}

type RowEndProps = PickRowViewProps & { panelId: string };

const MOST_LARGE_UNITS = 2;
const FEWEST_UNITS_WITH_REPEAT = 3;

/** A tap or someone else's change can remove the control in use, so focus goes to the open group or the row's own button. */
function useFocusKeptInRow() {
  const mainRef = useRef<HTMLButtonElement>(null);
  const inUse = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!inUse.current || inUse.current.isConnected) return;
    inUse.current = null;
    if (document.activeElement !== document.body) return;
    const row = mainRef.current?.closest("[data-line]");
    (row?.querySelector<HTMLElement>("[data-open-group]") ?? mainRef.current)?.focus();
  });
  return {
    mainRef,
    rememberControl: (event: { target: EventTarget }) => {
      inUse.current = event.target instanceof Element ? event.target.closest("button, input") : null;
    },
    forgetControl: () => {
      inUse.current = null;
    },
  };
}

function RepeatButton({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group/repeat relative z-10 -mx-2 -mt-1 -mb-2.5 flex h-11 items-center text-sm font-bold text-primary-text transition-[visibility,opacity] delay-300 duration-150 outline-none starting:invisible starting:opacity-0"
    >
      <span className="rounded-full px-2 py-0.5 transition-colors group-hover/repeat:bg-primary/15 group-focus-visible/repeat:ring-3 group-focus-visible/repeat:ring-ring/50 group-active/repeat:bg-primary/25">
        {text}
      </span>
    </button>
  );
}

function groupTap(
  { readOnly, panelId, onToggleGroup }: RowEndProps,
  item: RoomItem,
  group: GroupState | null,
): SpotTap | null {
  if (readOnly || !group) return null;
  return { kind: "group", open: group.kind === "open", panelId, onTap: () => onToggleGroup(item.id) };
}

function UnitsEnd({ row, ...props }: RowEndProps & { row: Extract<PickRow, { kind: "units" }> }) {
  const { people, selfId, readOnly, nudges, onPickUnit } = props;
  const nudged = useNudge<HTMLSpanElement>(nudges);
  return (
    <span ref={nudged} className="-mx-1 flex min-w-0 flex-wrap justify-end">
      {row.units.map(({ item, holders, held, group }, index) => {
        const pick: SpotTap = readOnly
          ? { kind: "none" }
          : { kind: "pick", held, onTap: () => onPickUnit(row.line, item) };
        return (
          <UnitSpot
            key={item.id}
            itemId={item.id}
            holders={holders}
            people={people}
            size={row.units.length > MOST_LARGE_UNITS ? "small" : "large"}
            name={unitName(row, index, people, selfId)}
            tap={groupTap({ row, ...props }, item, group) ?? pick}
          />
        );
      })}
    </span>
  );
}

function RowEnd(props: RowEndProps) {
  const { row, people, target, selfId, readOnly, onTake } = props;
  switch (row.kind) {
    case "single":
      return (
        <span className="-mx-1 flex">
          <UnitSpot
            itemId={row.item.id}
            holders={row.holders}
            people={people}
            size="large"
            name={groupName(row, people, selfId)}
            tap={groupTap(props, row.item, row.group) ?? { kind: "none" }}
          />
        </span>
      );
    case "units":
      return <UnitsEnd {...props} row={row} />;
    case "tally":
      return (
        <TallyRowControls
          row={row}
          target={target}
          names={targetNames(target, people, selfId)}
          people={people}
          readOnly={readOnly}
          onTake={() => onTake(row.line)}
        />
      );
  }
}

function roomForRepeat(row: PickRow, open: boolean): string | undefined {
  switch (row.kind) {
    case "single":
      return undefined;
    case "units": {
      const taken = row.units.some((unit) => unit.holders.faces.length > 0);
      if (!taken || row.units.length < FEWEST_UNITS_WITH_REPEAT) return undefined;
      return open ? "pt-6.25" : "py-6.25";
    }
    case "tally":
      return row.holders.faces.length > 0 ? "py-6.75" : undefined;
  }
}

function RowFoot({ row, target, isHost, showIcon, offersRepeat, onRepeat }: PickRowViewProps) {
  const { repeat, freeCents, ownCents } = row;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-4 text-sm text-muted-foreground",
        isHost ? "min-h-7.5" : "min-h-5.5",
        row.kind === "tally" && "mt-1",
        showIcon && (row.kind === "tally" ? "min-[380px]:pl-8.5" : "pl-8.5"),
      )}
    >
      {row.kind === "units" && ownCents !== null && <OwnPriceText cents={ownCents} />}
      {offersRepeat && repeat ? (
        <RepeatButton
          key={`${repeat.free} ${target.join(" ")}`}
          text={repeatText(repeat)}
          onClick={() => onRepeat(row.line)}
        />
      ) : (
        row.kind === "tally" && freeCents > 0 && <MissingText cents={freeCents} />
      )}
    </div>
  );
}

function MissingText({ cents }: { cents: number }) {
  return (
    <span className="whitespace-nowrap text-warning-text">
      falta <Money cents={cents} size="sm" className="font-bold text-warning-text" />
    </span>
  );
}

function hasFoot({ row, offersRepeat }: PickRowViewProps): boolean {
  if (offersRepeat) return true;
  if (row.kind === "tally") return row.freeCents > 0;
  return row.kind === "units" && row.ownCents !== null;
}

function RowTitle({ row, people, selfId, ownersId }: PickRowViewProps & { ownersId: string }) {
  return (
    <div data-glide="" className="min-w-0 flex-1 basis-24 py-0.5">
      <p className="leading-5 font-semibold wrap-break-word">{row.description}</p>
      <div className="flex flex-wrap gap-x-2.5 text-sm text-muted-foreground">
        <span className="whitespace-nowrap">
          {row.quantityLabel !== null && `${row.quantityLabel} × `}
          <Money cents={row.unitPriceCents} size="sm" className="font-normal tracking-normal" />
        </span>
        {row.kind !== "units" && row.ownCents !== null && <OwnPriceText cents={row.ownCents} />}
        {row.kind !== "tally" && row.freeCents > 0 && <MissingText cents={row.freeCents} />}
      </div>
      <p id={ownersId} className="sr-only">
        {rowOwners(row, people, selfId)}
      </p>
    </div>
  );
}

export function PickRowView(props: PickRowViewProps) {
  const { row, people, target, selfId, readOnly, isHost, showIcon } = props;
  const ownersId = useId();
  const panelId = useId();
  const { mainRef, rememberControl, forgetControl } = useFocusKeptInRow();
  const open = readOnly ? null : openGroupIn(row);
  const togglesGroup = row.kind === "single" && (open !== null || row.action === "open");
  const foot = hasFoot(props);
  return (
    <li
      data-line={row.key}
      onClickCapture={rememberControl}
      onFocusCapture={rememberControl}
      onBlurCapture={forgetControl}
      className={cn(
        "group/row relative isolate bg-card transition-colors first:rounded-t-2xl last:rounded-b-2xl motion-reduce:transition-none",
        row.marked && "bg-primary-tint",
      )}
    >
      <div className="relative">
        {!readOnly && (
          <button
            ref={mainRef}
            data-room-items={lineItems(row.line)
              .map((item) => item.id)
              .join(" ")}
            type="button"
            aria-label={rowActionName(row, targetNames(target, people, selfId))}
            aria-pressed={row.kind === "single" && !togglesGroup ? row.held : undefined}
            aria-describedby={ownersId}
            onClick={() => {
              if (togglesGroup) props.onToggleGroup(row.item.id);
              else props.onPick(row.line);
            }}
            className={cn(
              "absolute inset-0 outline-none group-first/row:rounded-t-2xl focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-primary-tint",
              !open && "group-last/row:rounded-b-2xl",
            )}
          />
        )}
        <div
          className={cn(
            "pointer-events-none px-3.5 py-2.5 transition-none [&_button]:pointer-events-auto",
            isHost && !foot && roomForRepeat(row, open !== null),
          )}
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            {showIcon && (
              <span data-glide="" className="flex shrink-0">
                <ItemIcon icon={row.icon} />
              </span>
            )}
            <RowTitle {...props} ownersId={ownersId} />
            <div
              data-glide={row.kind === "tally" ? "" : undefined}
              className="ml-auto flex min-h-11 min-w-0 items-center"
            >
              <RowEnd {...props} panelId={panelId} />
            </div>
          </div>
          {row.kind === "tally" && <TallyStrip row={row} people={people} showIcon={showIcon} />}
          {foot && <RowFoot {...props} />}
        </div>
      </div>
      {open && (
        <GroupPanel
          {...open}
          id={panelId}
          people={people}
          selfId={selfId}
          onSplit={props.onSplit}
          onSplitEnd={props.onSplitEnd}
          onLevel={props.onLevel}
        />
      )}
    </li>
  );
}
