import { useRef, useState } from "react";
import { flushSync } from "react-dom";

const COLLAPSED_ROOM_COUNT = 3;

/** Shows the first rooms until asked for all of them, then moves focus to the first one that appeared. */
export function useShowAllRooms<Room>(rooms: readonly Room[]) {
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const hasHidden = !all && rooms.length > COLLAPSED_ROOM_COUNT;

  function showAll() {
    flushSync(() => setAll(true));
    const row = listRef.current?.children[COLLAPSED_ROOM_COUNT];
    if (!(row instanceof HTMLElement)) return;
    if (!row.matches("a, button")) row.tabIndex = -1;
    row.focus();
  }

  return { listRef, visibleRooms: hasHidden ? rooms.slice(0, COLLAPSED_ROOM_COUNT) : rooms, hasHidden, showAll };
}
