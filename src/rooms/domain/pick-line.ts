import { splitTicksEvenly } from "@/rooms/domain/claims";
import { TICKS_PER_UNIT } from "@/rooms/domain/claim-quantity";
import { freeTicks, itemShares, type ItemEdit } from "@/rooms/domain/item-edits";
import type { AssignmentItemShare, RoomItem, RoomSnapshot, RoomView } from "@/rooms/domain/room";
import { lineItems, roomLines, type RoomLine } from "@/rooms/domain/room-lines";
import { activeParticipants } from "@/rooms/domain/room-snapshot";

export type PickTarget = { kind: "person"; participantId: string } | { kind: "everyone" };
export type PickAction = "add" | "join" | "remove";
export interface ItemChange {
  itemId: string;
  edit: ItemEdit;
}
export type Pick =
  | { kind: "change"; changes: ItemChange[] }
  | { kind: "refused"; reason: "divided" | "none_left" };

export function targetIds(room: RoomSnapshot, target: PickTarget): string[] {
  return target.kind === "person" ? [target.participantId] : activeParticipants(room).map(({ id }) => id);
}

function holdsAll(room: RoomSnapshot, item: RoomItem, participantIds: readonly string[]): boolean {
  const holders = new Set(itemShares(room, item.id).map((share) => share.participantId));
  return participantIds.every((id) => holders.has(id));
}

export function lineHeld(room: RoomSnapshot, line: RoomLine, target: PickTarget): boolean {
  const ids = targetIds(room, target);
  const held = (item: RoomItem) => holdsAll(room, item, ids);
  return target.kind === "person" ? lineItems(line).some(held) : lineItems(line).every(held);
}

export function pickAction(room: RoomSnapshot, line: RoomLine, target: PickTarget): PickAction {
  const held = lineHeld(room, line, target);
  switch (line.kind) {
    case "single":
      return held ? "remove" : "add";
    case "units":
      if (target.kind === "everyone") return held ? "remove" : "add";
      if (line.items.some((item) => itemShares(room, item.id).length === 0)) return "add";
      return held ? "remove" : "join";
    case "tally":
      return target.kind === "everyone" && held && freeTicks(room, line.item) === 0 ? "remove" : "add";
  }
}

function canJoin(view: RoomView, item: RoomItem): boolean {
  return view.role === "host" || item.splitMode === "shared" || freeTicks(view.room, item) > 0;
}

function membersChange(itemId: string, participantIds: readonly string[], member: boolean): ItemChange {
  const changes = Object.fromEntries(participantIds.map((id) => [id, member]));
  return { itemId, edit: { kind: "members", changes } };
}

export function pickUnit(view: RoomView, item: RoomItem, target: PickTarget): Pick {
  const ids = targetIds(view.room, target);
  const member = !holdsAll(view.room, item, ids);
  if (member && !canJoin(view, item)) return { kind: "refused", reason: "divided" };
  return { kind: "change", changes: [membersChange(item.id, ids, member)] };
}

function freeUnit(room: RoomSnapshot, items: readonly RoomItem[]): RoomItem | undefined {
  return items.find((item) => itemShares(room, item.id).length === 0);
}

function wholeUnitChange({ id, revision }: RoomItem, participantId: string): ItemChange {
  return {
    itemId: id,
    edit: { kind: "members", changes: { [participantId]: true }, whole: { participantId, revision } },
  };
}

export function anotherUnit(room: RoomSnapshot, itemId: string, participantId: string): ItemChange | null {
  const line = roomLines(room.items).find((candidate) => lineItems(candidate).some(({ id }) => id === itemId));
  const free = line && freeUnit(room, lineItems(line));
  return free ? wholeUnitChange(free, participantId) : null;
}

function pickFromUnits(view: RoomView, items: readonly RoomItem[], participantId: string): Pick {
  const { room } = view;
  const holders = (item: RoomItem) => itemShares(room, item.id).length;
  const free = freeUnit(room, items);
  if (free) return { kind: "change", changes: [wholeUnitChange(free, participantId)] };
  const theirs = items.filter((item) => holdsAll(room, item, [participantId]));
  if (theirs.length > 0) {
    return { kind: "change", changes: theirs.map((item) => membersChange(item.id, [participantId], false)) };
  }
  const fewest = items.filter((item) => canJoin(view, item)).sort((a, b) => holders(a) - holders(b)).at(0);
  if (!fewest) return { kind: "refused", reason: "divided" };
  return { kind: "change", changes: [membersChange(fewest.id, [participantId], true)] };
}

function pickEveryUnit(room: RoomSnapshot, items: readonly RoomItem[]): Pick {
  const ids = targetIds(room, { kind: "everyone" });
  const unfilled = items.filter((item) => !holdsAll(room, item, ids));
  const member = unfilled.length > 0;
  const changes = (member ? unfilled : items).map((item) => membersChange(item.id, ids, member));
  return { kind: "change", changes };
}

function splitChange(item: RoomItem, shares: AssignmentItemShare[]): Pick {
  return { kind: "change", changes: [{ itemId: item.id, edit: { kind: "split", shares, revision: item.revision } }] };
}

function shareTally(room: RoomSnapshot, item: RoomItem): Pick {
  const ids = targetIds(room, { kind: "everyone" });
  const shares = itemShares(room, item.id);
  const free = freeTicks(room, item);
  if (free > 0) {
    const held = new Map(shares.map(({ participantId, ticks }) => [participantId, ticks]));
    const filled = splitTicksEvenly(free, ids).map(({ participantId, ticks }) => ({
      participantId,
      ticks: ticks + (held.get(participantId) ?? 0),
    }));
    return splitChange(item, filled);
  }
  return shares.length === ids.length ? splitChange(item, []) : { kind: "refused", reason: "none_left" };
}

export function stepTally(view: RoomView, item: RoomItem, participantId: string, step: 1 | -1): Pick {
  const own = itemShares(view.room, item.id).find((share) => share.participantId === participantId)?.ticks ?? 0;
  const free = freeTicks(view.room, item);
  if (step === 1 && free === 0) return { kind: "refused", reason: "none_left" };
  const delta = step === 1 ? Math.min(TICKS_PER_UNIT, free) : -Math.min(TICKS_PER_UNIT, own);
  return { kind: "change", changes: [{ itemId: item.id, edit: { kind: "units", steps: { [participantId]: delta } } }] };
}

export function pickLine(view: RoomView, line: RoomLine, target: PickTarget): Pick {
  switch (line.kind) {
    case "single":
      return pickUnit(view, line.item, target);
    case "units":
      return target.kind === "person"
        ? pickFromUnits(view, line.items, target.participantId)
        : pickEveryUnit(view.room, line.items);
    case "tally":
      return target.kind === "person"
        ? stepTally(view, line.item, target.participantId, 1)
        : shareTally(view.room, line.item);
  }
}

export function undoDivision(
  before: RoomSnapshot,
  after: RoomSnapshot,
  now: RoomSnapshot,
  itemIds: readonly string[],
  unsavedIds: readonly string[],
): { changes: ItemChange[]; skipped: number } {
  const changes: ItemChange[] = [];
  let skipped = 0;
  for (const itemId of itemIds) {
    const current = now.items.find((item) => item.id === itemId);
    const divided = after.items.find((item) => item.id === itemId);
    if (!current || !divided || current.revision !== divided.revision || unsavedIds.includes(itemId)) {
      skipped += 1;
      continue;
    }
    const previous = itemShares(before, itemId);
    if (current.splitMode === "per_unit") {
      changes.push({ itemId, edit: { kind: "split", shares: previous, revision: current.revision } });
      continue;
    }
    const earlier = new Set(previous.map((share) => share.participantId));
    const added = itemShares(after, itemId).flatMap(({ participantId }) =>
      earlier.has(participantId) ? [] : [participantId],
    );
    if (added.length > 0) changes.push(membersChange(itemId, added, false));
  }
  return { changes, skipped };
}
