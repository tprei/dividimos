import { useMemo, useState } from "react";
import type { RoomSnapshot } from "@/rooms/domain/room";
import { previewLeftoverSplit, roomLeftoverItems } from "@/rooms/domain/room-leftovers";
import { useRoomPeople } from "@/rooms/ui/board/use-room-people";

function toggled(current: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Which leftover items the host wants to divide, and between whom. */
export function useLeftoverSplit(room: RoomSnapshot) {
  const [uncheckedIds, setUncheckedIds] = useState<ReadonlySet<string>>(new Set());
  const [chosenIds, setChosenIds] = useState<ReadonlySet<string>>(new Set());
  const people = useRoomPeople(room);
  const leftovers = useMemo(() => roomLeftoverItems(room), [room]);
  const checked = useMemo(() => leftovers.filter(({ item }) => !uncheckedIds.has(item.id)), [leftovers, uncheckedIds]);
  const chosen = useMemo(() => people.active.filter(({ id }) => chosenIds.has(id)), [people, chosenIds]);
  const preview = useMemo(
    () => previewLeftoverSplit(room, checked.map(({ item }) => item.id), chosen.map(({ id }) => id)),
    [room, checked, chosen],
  );
  return {
    people,
    leftovers,
    checked,
    chosen,
    preview,
    uncheckedIds,
    chosenIds,
    toggleItem: (itemId: string) => setUncheckedIds((current) => toggled(current, itemId)),
    togglePerson: (participantId: string) => setChosenIds((current) => toggled(current, participantId)),
  };
}

export type LeftoverSplit = ReturnType<typeof useLeftoverSplit>;
