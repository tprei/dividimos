import { splitTicksEvenly } from "@/rooms/domain/claims";
import { TICKS_PER_UNIT } from "@/rooms/domain/claim-quantity";
import { freeTicks, itemShares, type ItemEdit } from "@/rooms/domain/item-edits";
import type { AssignmentItemShare, RoomItem, RoomSnapshot, RoomView } from "@/rooms/domain/room";
import { lineItems, roomLines, type RoomLine } from "@/rooms/domain/room-lines";
import { activeParticipants } from "@/rooms/domain/room-snapshot";

export type PickTarget = readonly string[];
export type PickAction = "add" | "remove" | "full";
export interface ItemChange {
  itemId: string;
  edit: ItemEdit;
}
export interface RepeatOffer {
  free: number;
  units: number;
  wholeLine: boolean;
}
export type Pick =
  | { kind: "change"; adds: boolean; changes: ItemChange[] }
  | { kind: "refused"; reason: "nobody_lit" | "divided" | "units_taken" | "none_left" };

const NOBODY_LIT: Pick = { kind: "refused", reason: "nobody_lit" };

export function litPeople(room: RoomSnapshot, participantIds: readonly string[]): PickTarget {
  const lit = new Set(participantIds);
  return activeParticipants(room).flatMap(({ id }) => (lit.has(id) ? [id] : []));
}

export function everyoneIn(room: RoomSnapshot): PickTarget {
  return activeParticipants(room).map(({ id }) => id);
}

export function toggleLit(room: RoomSnapshot, target: PickTarget, participantId: string): PickTarget {
  const others = target.filter((id) => id !== participantId);
  return litPeople(room, others.length < target.length ? others : [...target, participantId]);
}

export function isEveryoneLit(room: RoomSnapshot, target: PickTarget): boolean {
  return litPeople(room, target).length === activeParticipants(room).length;
}

function holdsAll(room: RoomSnapshot, item: RoomItem, target: PickTarget): boolean {
  const holders = new Set(itemShares(room, item.id).map((share) => share.participantId));
  return target.length > 0 && target.every((id) => holders.has(id));
}

export function lineHeld(room: RoomSnapshot, line: RoomLine, target: PickTarget): boolean {
  return lineItems(line).some((item) => holdsAll(room, item, target));
}

function freeUnits(room: RoomSnapshot, items: readonly RoomItem[]): RoomItem[] {
  return items.filter((item) => itemShares(room, item.id).length === 0);
}

export function pickAction(room: RoomSnapshot, line: RoomLine, target: PickTarget): PickAction {
  switch (line.kind) {
    case "single":
      return lineHeld(room, line, target) ? "remove" : "add";
    case "units":
      return freeUnits(room, line.items).length > 0 ? "add" : "full";
    case "tally":
      return freeTicks(room, line.item) > 0 ? "add" : "full";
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
  if (target.length === 0) return NOBODY_LIT;
  const adds = !holdsAll(view.room, item, target);
  if (adds && !canJoin(view, item)) return { kind: "refused", reason: "divided" };
  return { kind: "change", adds, changes: [membersChange(item.id, target, adds)] };
}

function wholeUnitChange({ id, revision }: RoomItem, participantId: string): ItemChange {
  return {
    itemId: id,
    edit: { kind: "members", changes: { [participantId]: true }, whole: { participantId, revision } },
  };
}

export function anotherUnit(room: RoomSnapshot, itemId: string, participantId: string): ItemChange | null {
  const line = roomLines(room.items).find((candidate) => lineItems(candidate).some(({ id }) => id === itemId));
  const free = line && freeUnits(room, lineItems(line)).at(0);
  return free ? wholeUnitChange(free, participantId) : null;
}

function takeUnits(items: readonly RoomItem[], target: PickTarget): Pick {
  const changes = items.map((item) => {
    if (target.length === 1) return wholeUnitChange(item, target[0]);
    const { itemId, edit } = membersChange(item.id, target, true);
    return { itemId, edit: { ...edit, expected: item.revision, taking: true as const } };
  });
  return { kind: "change", adds: true, changes };
}

function stepsChange(item: RoomItem, adds: boolean, shares: readonly AssignmentItemShare[]): Pick {
  const steps = Object.fromEntries(shares.map(({ participantId, ticks }) => [participantId, adds ? ticks : -ticks]));
  return { kind: "change", adds, changes: [{ itemId: item.id, edit: { kind: "units", steps } }] };
}

function addToTally(room: RoomSnapshot, item: RoomItem, target: PickTarget, units = 1): Pick {
  if (target.length === 0) return NOBODY_LIT;
  const free = freeTicks(room, item);
  if (free === 0) return { kind: "refused", reason: "none_left" };
  const parts =
    free < TICKS_PER_UNIT
      ? splitTicksEvenly(free, target)
      : splitTicksEvenly(TICKS_PER_UNIT, target).map(({ participantId, ticks }) => ({
          participantId,
          ticks: ticks * units,
        }));
  return stepsChange(item, true, parts);
}

function partsInTally(room: RoomSnapshot, item: RoomItem, target: PickTarget): AssignmentItemShare[] {
  const held = new Map(itemShares(room, item.id).map(({ participantId, ticks }) => [participantId, ticks]));
  const unit = splitTicksEvenly(TICKS_PER_UNIT, target);
  const together = target.reduce((sum, id) => sum + (held.get(id) ?? 0), 0);
  return unit.map(({ participantId, ticks }) => ({
    participantId,
    ticks: together <= TICKS_PER_UNIT ? (held.get(participantId) ?? 0) : Math.min(ticks, held.get(participantId) ?? 0),
  }));
}

export function canTakeFromTally(room: RoomSnapshot, item: RoomItem, target: PickTarget): boolean {
  const parts = partsInTally(room, item, target);
  const taken = parts.reduce((sum, { ticks }) => sum + ticks, 0);
  if (taken === 0) return false;
  const together = itemShares(room, item.id)
    .filter(({ participantId }) => target.includes(participantId))
    .reduce((sum, { ticks }) => sum + ticks, 0);
  return target.length === 1 || together <= TICKS_PER_UNIT || taken === TICKS_PER_UNIT;
}

export function takeFromTally(room: RoomSnapshot, item: RoomItem, target: PickTarget): Pick {
  if (target.length === 0) return NOBODY_LIT;
  return stepsChange(
    item,
    false,
    partsInTally(room, item, target).filter(({ ticks }) => ticks > 0),
  );
}

export function pickLine(view: RoomView, line: RoomLine, target: PickTarget): Pick {
  if (target.length === 0) return NOBODY_LIT;
  switch (line.kind) {
    case "single":
      return pickUnit(view, line.item, target);
    case "units": {
      const free = freeUnits(view.room, line.items);
      return free.length === 0 ? { kind: "refused", reason: "units_taken" } : takeUnits(free.slice(0, 1), target);
    }
    case "tally":
      return addToTally(view.room, line.item, target);
  }
}

function heldOnlyBy(room: RoomSnapshot, item: RoomItem, target: PickTarget): boolean {
  return itemShares(room, item.id).length === target.length && holdsAll(room, item, target);
}

function tallySharedOnlyBy(
  room: RoomSnapshot,
  line: Extract<RoomLine, { kind: "tally" }>,
  target: PickTarget,
): boolean {
  const ticks = itemShares(room, line.item.id).map((share) => share.ticks);
  return heldOnlyBy(room, line.item, target) && Math.max(...ticks) - Math.min(...ticks) <= line.units;
}

export function repeatOffer(room: RoomSnapshot, line: RoomLine, target: PickTarget): RepeatOffer | null {
  if (line.kind === "single" || target.length === 0) return null;
  const least = target.length === 1 ? 2 : 1;
  if (line.kind === "tally") {
    const free = Math.floor(freeTicks(room, line.item) / TICKS_PER_UNIT);
    return free < least ? null : { free, units: line.units, wholeLine: tallySharedOnlyBy(room, line, target) };
  }
  const free = freeUnits(room, line.items);
  if (free.length < least) return null;
  const wholeLine = line.items.every((item) => free.includes(item) || heldOnlyBy(room, item, target));
  return { free: free.length, units: line.items.length, wholeLine };
}

export function regroup(room: RoomSnapshot, itemId: string, people: PickTarget): ItemChange {
  const holders = new Set(itemShares(room, itemId).map((share) => share.participantId));
  const changes = Object.fromEntries(
    everyoneIn(room).flatMap((id) => (holders.has(id) === people.includes(id) ? [] : [[id, people.includes(id)]])),
  );
  return { itemId, edit: { kind: "members", changes } };
}

export function repeatOnLine(view: RoomView, line: RoomLine, target: PickTarget): Pick {
  if (target.length === 0) return NOBODY_LIT;
  if (line.kind !== "tally") return takeUnits(freeUnits(view.room, lineItems(line)), target);
  const free = repeatOffer(view.room, line, target)?.free ?? 0;
  return addToTally(view.room, line.item, target, free);
}
