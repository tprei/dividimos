import type { ClaimMode } from "@/expenses/domain/claim-mode";
import { splitTicksEvenly } from "@/rooms/domain/claims";
import type { AssignmentItemShare, RoomItem, RoomSnapshot, RoomView } from "@/rooms/domain/room";
import { capacityTicks } from "@/rooms/domain/room-preview";
import { activeParticipants } from "@/rooms/domain/room-snapshot";

export interface SentShare {
  participantId: string;
  from: number;
  ticks: number;
}

export interface SentClaim {
  claims: readonly SentShare[];
  revision: number;
}

export interface SentMode {
  revision: number;
  shares: readonly AssignmentItemShare[];
}

export interface WholeUnit {
  participantId: string;
  revision: number;
}

/** Someone leaving this unit for a free one. One write does both, so nobody ever pays for the two. */
export interface UnitMove {
  participantId: string;
  toItemId: string;
}

export type ItemEdit =
  | {
      kind: "members";
      changes: Readonly<Record<string, boolean>>;
      whole?: WholeUnit;
      move?: UnitMove;
      expected?: number;
      taking?: true;
      trailing?: true;
    }
  | { kind: "units"; steps: Readonly<Record<string, number>>; sent?: SentClaim }
  | { kind: "split"; shares: readonly AssignmentItemShare[]; revision: number; modeSent?: SentMode };

export interface ServerItem {
  item: RoomItem;
  shares: readonly AssignmentItemShare[];
}

export type ItemEdits = Readonly<Record<string, ItemEdit>>;

export type ItemWrite =
  | { kind: "member"; participantId: string; member: boolean }
  | ({ kind: "move" } & UnitMove)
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

type EditOf<Kind extends ItemEdit["kind"]> = Extract<ItemEdit, { kind: Kind }>;

function membersAfterSplit(
  split: EditOf<"split">,
  changes: Readonly<Record<string, boolean>>,
  server: ServerItem | undefined,
): ItemEdit {
  const fromThisItem =
    server !== undefined &&
    (server.item.revision === split.revision || server.item.revision - 1 === split.modeSent?.revision);
  const dropped = fromThisItem ? server.shares.map(({ participantId }) => [participantId, false]) : [];
  const kept = split.shares.map(({ participantId, ticks }) => [participantId, ticks > 0]);
  return {
    kind: "members",
    changes: { ...Object.fromEntries([...dropped, ...kept]), ...changes },
    expected: fromThisItem ? server.item.revision : split.revision,
  };
}

function steppedSplit(split: EditOf<"split">, steps: Readonly<Record<string, number>>): ItemEdit {
  const ticks = ticksById(split.shares);
  for (const [participantId, step] of Object.entries(steps)) {
    ticks.set(participantId, Math.max(0, (ticks.get(participantId) ?? 0) + step));
  }
  return { ...split, shares: [...ticks].map(([participantId, held]) => ({ participantId, ticks: held })) };
}

export function mergeItemEdit(pending: ItemEdit | undefined, next: ItemEdit, server?: ServerItem): ItemEdit {
  if (pending?.kind === "members" && next.kind === "members") {
    const changes = { ...pending.changes, ...next.changes };
    const move = pending.move && pending.move.participantId in next.changes ? undefined : pending.move;
    if (next.expected !== undefined || pending.expected === undefined) return { ...next, changes, move };
    return { ...next, changes, move, expected: pending.expected, taking: pending.taking, trailing: true };
  }
  if (pending?.kind === "units" && next.kind === "units") {
    const steps = { ...pending.steps };
    for (const [participantId, step] of Object.entries(next.steps)) {
      steps[participantId] = (steps[participantId] ?? 0) + step;
    }
    return { ...pending, steps };
  }
  if (pending?.kind === "split") {
    if (next.kind === "units") return steppedSplit(pending, next.steps);
    if (next.kind === "members") return membersAfterSplit(pending, next.changes, server);
    return { ...next, modeSent: pending.modeSent };
  }
  return next;
}

/** A claim the server already shows, so its step must not be counted again. */
export function claimLanded(room: RoomSnapshot, item: RoomItem, sent: SentClaim): boolean {
  const held = ticksById(itemShares(room, item.id));
  return (
    item.revision > sent.revision &&
    sent.claims.every(({ participantId, ticks }) => (held.get(participantId) ?? 0) === ticks)
  );
}

/**
 * Who wanted this unit whole and found someone else on it. Two taps are two
 * revisions; one revision with several people is the host dividing the rest.
 */
export function crowdedOut(room: RoomSnapshot, item: RoomItem, edit: ItemEdit): string | null {
  if (item.splitMode !== "shared" || edit.kind !== "members" || !edit.whole) return null;
  const { whole, changes } = edit;
  const holders = itemShares(room, item.id).map((share) => share.participantId);
  const others = holders.filter((id) => id !== whole.participantId && changes[id] !== false);
  const divided = holders.includes(whole.participantId) && item.revision === whole.revision + 1;
  return others.length > 0 && !divided ? whole.participantId : null;
}

/** Drops what the server already shows: the unit someone wanted whole, and the move of someone who left. */
export function withUnitLanded(edit: ItemEdit, room: RoomSnapshot, itemId: string): ItemEdit {
  if (edit.kind !== "members") return edit;
  const { whole, move } = edit;
  const holds = (id: string) => itemShares(room, itemId).some(({ participantId }) => participantId === id);
  return {
    ...edit,
    whole: whole && holds(whole.participantId) ? undefined : whole,
    move: move && !holds(move.participantId) ? undefined : move,
  };
}

export function withoutMember(edit: ItemEdit, participantId: string, toItemId?: string): ItemEdit {
  if (edit.kind !== "members") return edit;
  const move = toItemId === undefined ? undefined : { participantId, toItemId };
  return { kind: "members", changes: { ...edit.changes, [participantId]: false }, move };
}

/** Takes back what was asked for this person on a unit they could not move to. */
export function withoutRequest(edit: ItemEdit, participantId: string): ItemEdit {
  if (edit.kind !== "members") return edit;
  const others = Object.entries(edit.changes).filter(([id]) => id !== participantId);
  return { kind: "members", changes: Object.fromEntries(others) };
}

export function withoutSentClaim(edit: ItemEdit, landed: boolean): ItemEdit {
  if (edit.kind !== "units" || !edit.sent) return edit;
  const { sent, ...rest } = edit;
  if (!landed) return rest;
  const steps = { ...rest.steps };
  for (const { participantId, from, ticks } of sent.claims) {
    const left = (steps[participantId] ?? 0) - (ticks - from);
    if (left === 0) delete steps[participantId];
    else steps[participantId] = left;
  }
  return { ...rest, steps };
}

export function ownModeLanded(room: RoomSnapshot, item: RoomItem, sent: SentMode): boolean {
  const shares = itemShares(room, item.id);
  return (
    item.splitMode === "per_unit" &&
    item.revision === sent.revision + 1 &&
    shares.length === sent.shares.length &&
    shares.every(
      ({ participantId, ticks }, index) =>
        participantId === sent.shares[index].participantId && ticks === sent.shares[index].ticks,
    )
  );
}

function wantedUnits(room: RoomSnapshot, item: RoomItem, edit: EditOf<"units">): [string, number][] {
  const held = ticksById(itemShares(room, item.id));
  const applied = edit.sent && claimLanded(room, item, edit.sent) ? edit.sent.claims : [];
  return Object.entries(edit.steps).map(([participantId, step]) => {
    const landed = applied.find((claim) => claim.participantId === participantId);
    const done = landed ? landed.ticks - landed.from : 0;
    return [participantId, Math.max(0, (held.get(participantId) ?? 0) + step - done)];
  });
}

function unitShares(room: RoomSnapshot, item: RoomItem, edit: EditOf<"units">): AssignmentItemShare[] {
  const held = ticksById(itemShares(room, item.id));
  let free = freeTicks(room, item);
  const releasesFirst = wantedUnits(room, item, edit).sort(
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
      return unitShares(view.room, item, edit);
    case "split":
      return inRoomOrder(view.room, ticksById(edit.shares));
  }
}

export function asksMoreThanFree(view: RoomView, item: RoomItem, edit: ItemEdit): boolean {
  if (edit.kind === "split") return false;
  const granted = ticksById(desiredShares(view, item, edit));
  const requested = new Map(edit.kind === "units" ? wantedUnits(view.room, item, edit) : []);
  return activeParticipants(view.room).some(({ id }) => {
    const ticks = granted.get(id) ?? 0;
    return edit.kind === "units" ? ticks < (requested.get(id) ?? 0) : ticks === 0 && edit.changes[id] === true;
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
  if (membershipOnly && edit.move && current.has(edit.move.participantId)) return [{ kind: "move", ...edit.move }];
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
      if (view.role === "host" && changed.length > 1) {
        const shares = changed.map(({ participantId, ticks }) => ({ participantId, ticks }));
        return [{ kind: "claims", shares, revision: item.revision }];
      }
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
