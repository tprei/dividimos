"use client";

import { useLayoutEffect, useRef } from "react";
import type { PickRow, SplitPanelState } from "@/rooms/domain/pick-rows";
import type { AssignmentItemShare, RoomItem } from "@/rooms/domain/room";
import { SplitPanel } from "@/rooms/ui/board/split-panel";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";

export interface OpenGroup {
  item: RoomItem;
  state: SplitPanelState;
}

const SPACE_ABOVE_PILL_PX = 12;

interface GroupPanelProps extends OpenGroup {
  id: string;
  people: RoomPeople;
  selfId: string;
  onSplit: (item: RoomItem, shares: AssignmentItemShare[]) => void;
  onSplitEnd: () => void;
  onLevel: (itemId: string) => void;
}

export function openGroupIn(row: PickRow): OpenGroup | null {
  switch (row.kind) {
    case "single":
      return row.group?.kind === "open" ? { item: row.item, state: row.group } : null;
    case "units": {
      const [open] = row.units.flatMap(({ item, group }) => (group?.kind === "open" ? [{ item, state: group }] : []));
      return open ?? null;
    }
    case "tally":
      return null;
  }
}

function middleWithin(row: HTMLElement, pill: HTMLElement): number {
  let left = pill.offsetWidth / 2;
  let node: Element | null = pill;
  while (node instanceof HTMLElement && node !== row) {
    left += node.offsetLeft;
    node = node.offsetParent;
  }
  return left;
}

function revealAboveBar(panel: HTMLElement, pill: HTMLElement) {
  const bar = panel.closest("[data-room]")?.querySelector<HTMLElement>("[data-room-bar]");
  if (!bar) return;
  const pillToPanel = panel.getBoundingClientRect().top - pill.getBoundingClientRect().top;
  panel.style.scrollMarginTop = `${pillToPanel + SPACE_ABOVE_PILL_PX}px`;
  panel.style.scrollMarginBottom = `${bar.offsetHeight}px`;
  panel.scrollIntoView({ block: "nearest" });
}

function useNotchUnderPill(itemId: string, peopleCount: number) {
  const panel = useRef<HTMLDivElement>(null);
  const notch = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const row = panel.current?.closest<HTMLElement>("[data-line]");
    const pill = row?.querySelector<HTMLElement>("[data-open-group]");
    if (!row || !pill) return;
    const place = () => {
      if (notch.current) notch.current.style.left = `${middleWithin(row, pill)}px`;
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(row);
    resized.observe(pill);
    if (panel.current) revealAboveBar(panel.current, pill);
    return () => resized.disconnect();
  }, [itemId, peopleCount]);
  return { panel, notch };
}

export function GroupPanel({ id, item, state, people, selfId, onSplit, onSplitEnd, onLevel }: GroupPanelProps) {
  const { panel, notch } = useNotchUnderPill(item.id, state.people.length);
  return (
    <div
      id={id}
      ref={panel}
      className="relative bg-(--strip) pt-1 pb-2 [--strip:color-mix(in_oklab,var(--foreground)_7%,var(--card))] group-last/row:rounded-b-2xl motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in"
    >
      <span
        ref={notch}
        aria-hidden="true"
        className="absolute -top-1.5 size-3.5 -translate-x-1/2 rotate-45 rounded-tl-xs bg-(--strip)"
      />
      <SplitPanel
        key={item.id}
        item={item}
        state={state}
        people={people}
        selfId={selfId}
        onSplit={(shares) => onSplit(item, shares)}
        onSplitEnd={onSplitEnd}
        onLevel={() => onLevel(item.id)}
      />
    </div>
  );
}
