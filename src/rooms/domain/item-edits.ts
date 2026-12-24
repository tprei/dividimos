import type { ClaimMode } from "@/expenses/domain/claim-mode";
import { splitTicksEvenly } from "@/rooms/domain/claims";
import type { AssignmentItemShare, RoomItem, RoomSnapshot, RoomView } from "@/rooms/domain/room";
import { capacityTicks } from "@/rooms/domain/room-preview";
import { activeParticipants } from "@/rooms/domain/room-snapshot";

export type ItemEdit =
  | { kind: "members"; changes: Readonly<Record<string, boolean>> }
  | { kind: "units"; ticks: Readonly<Record<string, number>> }
  | { kind: "split"; shares: readonly AssignmentItemShare[]; revision: number };

export type ItemEdits = Readonly<Record<string, ItemEdit>>;

export type ItemWrite =
  | { kind: "member"; participantId: string; member: boolean }
  | { kind: "claim"; participantId: string; ticks: number; revision: number }
  | { kind: "claims"; shares: AssignmentItemShare[]; revision: number }
  | { kind: "mode"; mode: ClaimMode; revision: number }
  | { kind: "leftovers"; participantIds: string[]; revision: number };

interface ShareChange {
  participantId: string;
  before: number;
  ticks: number;
}

function inRoomOrder(room: RoomSnapshot, ticksById: ReadonlyMap<string, number>): AssignmentItemShare[] {
  return activeParticipants(room).flatMap(({ id }) => {
    const ticks = ticksById.get(id) ?? 0;
    return ticks > 0 ? [{ participantId: id, ticks }] : [];
  });
}

function ticksById(shares: readonly AssignmentItemShare[]): Map<string, number> {
  return new Map(shares.map(({ participantId, ticks }) => [participantId, ticks]));
}

export function itemShares(room: RoomSnapshot, itemId: string): AssignmentItemShare[] {
  return inRoomOrder(room, ticksById(room.claims.filter((claim) => claim.itemId === itemId)));
}

export function freeTicks(room: RoomSnapshot, item: RoomItem): number {
  return itemShares(room, item.id).reduce((free, share) => free - share.ticks, capacityTicks(item));
}

export function mergeItemEdit(pending: ItemEdit | undefined, next: ItemEdit): ItemEdit {
  if (pending?.kind === "members" && next.kind === "members") {
    return { kind: "members", changes: { ...pending.changes, ...next.changes } };
  }
  if (pending?.kind === "units" && next.kind === "units") {
    return { kind: "units", ticks: { ...pending.ticks, ...next.ticks } };
  }
  if (pending?.kind === "split" && next.kind === "units") {
    const ticks = { ...Object.fromEntries(ticksById(pending.shares)), ...next.ticks };
    return {
      kind: "split",
      shares: Object.entries(ticks).map(([participantId, held]) => ({ participantId, ticks: held })),
      revision: pending.revision,
    };
  }
  return next;
}

function unitShares(
  room: RoomSnapshot,
  item: RoomItem,
  wanted: Readonly<Record<string, number>>,
): AssignmentItemShare[] {
  const held = ticksById(itemShares(room, item.id));
  let free = freeTicks(room, item);
  const releasesFirst = Object.entries(wanted).sort(
    ([left, leftTicks], [right, rightTicks]) =>
      leftTicks - (held.get(left) ?? 0) - (rightTicks - (held.get(right) ?? 0)),
  );
  for (const [participantId, ticks] of releasesFirst) {
    const own = held.get(participantId) ?? 0;
    const next = Math.min(ticks, own + free);
    free += own - next;
    held.set(participantId, next);
  }
  return inRoomOrder(room, held);
}

function memberShares(
  view: RoomView,
  item: RoomItem,
  changes: Readonly<Record<string, boolean>>,
): AssignmentItemShare[] {
  const { room } = view;
  const held = ticksById(itemShares(room, item.id));
  if (view.role === "participant" && item.splitMode === "per_unit") {
    const self = room.selfParticipantId;
    if (self in changes) held.set(self, changes[self] ? held.get(self) ?? freeTicks(room, item) : 0);
    return inRoomOrder(room, held);
  }
  const members = activeParticipants(room)
    .map(({ id }) => id)
    .filter((id) => changes[id] ?? held.has(id));
  return splitTicksEvenly(capacityTicks(item), members);
}

function desiredShares(view: RoomView, item: RoomItem, edit: ItemEdit): AssignmentItemShare[] {
  switch (edit.kind) {
    case "members":
      return memberShares(view, item, edit.changes);
    case "units":
      return unitShares(view.room, item, edit.ticks);
    case "split":
      return inRoomOrder(view.room, ticksById(edit.shares));
  }
}

export function asksMoreThanFree(view: RoomView, item: RoomItem, edit: ItemEdit): boolean {
  if (edit.kind === "split") return false;
  const granted = ticksById(desiredShares(view, item, edit));
  return activeParticipants(view.room).some(({ id }) => {
    const ticks = granted.get(id) ?? 0;
    return edit.kind === "units" ? ticks < (edit.ticks[id] ?? 0) : ticks === 0 && edit.changes[id] === true;
  });
}

export function applyItemEdits(view: RoomView, edits: ItemEdits): RoomView {
  if (Object.keys(edits).length === 0) return view;
  const { room } = view;
  const claims = room.claims.filter((claim) => !(claim.itemId in edits));
  for (const item of room.items) {
    if (!(item.id in edits)) continue;
    for (const share of desiredShares(view, item, edits[item.id])) claims.push({ itemId: item.id, ...share });
  }
  const participants =
    view.role === "participant"
      ? room.participants.map((person) =>
          person.id === room.selfParticipantId ? { ...person, done: false } : person,
        )
      : room.participants;
  return { ...view, room: { ...room, claims, participants } };
}

function memberWrites(
  view: RoomView,
  item: RoomItem,
  changed: readonly ShareChange[],
  wanted: readonly AssignmentItemShare[],
): ItemWrite[] {
  const memberWrite = ({ participantId, ticks }: ShareChange): ItemWrite => ({
    kind: "member",
    participantId,
    member: ticks > 0,
  });
  if (view.role === "participant") {
    const [own] = changed;
    if (item.splitMode === "shared") return [memberWrite(own)];
    return [{ kind: "claim", participantId: own.participantId, ticks: own.ticks, revision: item.revision }];
  }
  if (item.splitMode === "per_unit") return [{ kind: "mode", mode: "shared", revision: item.revision }];
  if (wanted.length >= 2 && itemShares(view.room, item.id).length === 0) {
    const participantIds = wanted.map(({ participantId }) => participantId);
    return [{ kind: "leftovers", participantIds, revision: item.revision }];
  }
  return changed.map(memberWrite);
}

export function itemWrites(view: RoomView, item: RoomItem, edit: ItemEdit): ItemWrite[] {
  const current = ticksById(itemShares(view.room, item.id));
  const wanted = desiredShares(view, item, edit);
  const wantedTicks = ticksById(wanted);
  const membershipOnly = edit.kind === "members" && item.splitMode === "shared";
  const changed = activeParticipants(view.room).flatMap(({ id }): ShareChange[] => {
    const before = current.get(id) ?? 0;
    const ticks = wantedTicks.get(id) ?? 0;
    const same = membershipOnly ? before > 0 === ticks > 0 : before === ticks;
    return same ? [] : [{ participantId: id, before, ticks }];
  });
  const levelsDividedItem =
    edit.kind === "members" && view.role === "host" && item.splitMode === "per_unit" && wanted.length > 0;
  if (changed.length === 0 && !levelsDividedItem) return [];
  switch (edit.kind) {
    case "members":
      return memberWrites(view, item, changed, wanted);
    case "units": {
      const { participantId, ticks } = changed.find((change) => change.ticks < change.before) ?? changed[0];
      return [{ kind: "claim", participantId, ticks, revision: item.revision }];
    }
    case "split": {
      if (item.splitMode === "shared") return [{ kind: "mode", mode: "per_unit", revision: item.revision }];
      const shares = changed.map(({ participantId, ticks }) => ({ participantId, ticks }));
      return [{ kind: "claims", shares, revision: item.revision }];
    }
  }
}
