import { type ClaimMode, hasSeveralUnits } from "@/expenses/domain/claim-mode";
import {
  applyItemEdits,
  freeTicks,
  type ItemEdit,
  type ItemEdits,
  itemShares,
  ownModeLanded,
} from "@/rooms/domain/item-edits";
import type { ItemChange } from "@/rooms/domain/pick-line";
import type { AssignmentItemShare, RoomItem, RoomView } from "@/rooms/domain/room";
import { activeParticipants } from "@/rooms/domain/room-snapshot";

const MOST_UNDO_ACTIONS = 20;

export interface RoomOnScreen {
  view: RoomView;
  edits: ItemEdits;
}

export interface ItemState {
  shares: readonly AssignmentItemShare[];
  splitMode: ClaimMode;
}

export interface UndoItem {
  itemId: string;
  before: ItemState;
  after: ItemState;
}

export interface UndoAction {
  items: readonly UndoItem[];
  drag: string | null;
  waiting?: symbol;
}

export interface MovedPick {
  fromItemId: string;
  toItemId: string;
  participantId: string;
}

export interface UndoResult {
  changes: ItemChange[];
  skipped: number;
}

function sameShares(left: readonly AssignmentItemShare[], right: readonly AssignmentItemShare[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      ({ participantId, ticks }, index) =>
        participantId === right[index].participantId && ticks === right[index].ticks,
    )
  );
}

function shownSplitMode({ view, edits }: RoomOnScreen, item: RoomItem): ClaimMode {
  const edit = edits[item.id];
  if (edit?.kind === "split") return "per_unit";
  return edit?.kind === "members" && view.role === "host" ? "shared" : item.splitMode;
}

function itemStates(screen: RoomOnScreen, itemIds: readonly string[]): Map<string, ItemState> {
  const { room } = applyItemEdits(screen.view, screen.edits);
  return new Map(
    room.items
      .filter(({ id }) => itemIds.includes(id))
      .map((item) => [item.id, { shares: itemShares(room, item.id), splitMode: shownSplitMode(screen, item) }]),
  );
}

export function recordAction(
  history: readonly UndoAction[],
  before: RoomOnScreen,
  after: RoomOnScreen,
  itemIds: readonly string[],
  drag: string | null = null,
): readonly UndoAction[] {
  const earlier = itemStates(before, itemIds);
  const later = itemStates(after, itemIds);
  let items: UndoItem[] = [...earlier].flatMap(([itemId, state]) => {
    const next = later.get(itemId);
    return next && !sameShares(state.shares, next.shares) ? [{ itemId, before: state, after: next }] : [];
  });
  if (items.length === 0) return history;
  let kept = history;
  const last = history.at(-1);
  if (drag !== null && last?.drag === drag && sameShares(last.items[0].after.shares, items[0].before.shares)) {
    kept = history.slice(0, -1);
    const [first] = last.items;
    const [latest] = items;
    items = sameShares(first.before.shares, latest.after.shares) ? [] : [{ ...first, after: latest.after }];
  }
  return items.length === 0 ? kept : [...kept, { items, drag }].slice(-MOST_UNDO_ACTIONS);
}

export function endDrag(history: readonly UndoAction[]): readonly UndoAction[] {
  const last = history.at(-1);
  return !last || last.drag === null ? history : [...history.slice(0, -1), { ...last, drag: null }];
}

export function reserveAction(history: readonly UndoAction[], waiting: symbol): readonly UndoAction[] {
  return [...history, { items: [], drag: null, waiting }].slice(-MOST_UNDO_ACTIONS);
}

export function settleAction(
  history: readonly UndoAction[],
  waiting: symbol,
  answered: readonly UndoAction[],
): readonly UndoAction[] {
  return history.flatMap((action) => (action.waiting === waiting ? answered : [action]));
}

export function followMove(
  history: readonly UndoAction[],
  { fromItemId, toItemId, participantId }: MovedPick,
  screen: RoomOnScreen,
): readonly UndoAction[] {
  const joined = ({ itemId, before, after }: UndoItem) =>
    itemId === fromItemId && ticksOf(before.shares, participantId) === 0 && ticksOf(after.shares, participantId) > 0;
  const at = history.findLastIndex((action) => action.items.some(joined));
  const landed = itemStates(screen, [toItemId]).get(toItemId);
  if (at < 0 || !landed) return history;
  const moved = { itemId: toItemId, before: { shares: [], splitMode: landed.splitMode }, after: landed };
  const items = history[at].items.map((item) => (joined(item) ? moved : item));
  return history.with(at, { ...history[at], items });
}

function ticksOf(shares: readonly AssignmentItemShare[], participantId: string): number {
  return shares.find((share) => share.participantId === participantId)?.ticks ?? 0;
}

function hostEdit(
  { view, edits }: RoomOnScreen,
  item: RoomItem,
  shown: readonly AssignmentItemShare[],
  { before, after }: UndoItem,
): ItemEdit | null {
  const people = activeParticipants(view.room).map(({ id }) => id);
  const gone = before.shares.some(({ participantId }) => !people.includes(participantId));
  const pending = edits[item.id];
  const behind =
    pending?.kind === "split" &&
    pending.revision !== item.revision &&
    !(pending.modeSent && ownModeLanded(view.room, item, pending.modeSent));
  if (gone || behind || !sameShares(shown, after.shares)) return null;
  if (before.splitMode === "per_unit") return { kind: "split", shares: before.shares, revision: item.revision };
  const holding = [...shown, ...itemShares(view.room, item.id)];
  const changes = Object.fromEntries(
    people.flatMap((id) => {
      const held = ticksOf(before.shares, id) > 0;
      return held || ticksOf(holding, id) > 0 ? [[id, held]] : [];
    }),
  );
  return { kind: "members", changes, expected: item.revision };
}

function sameOthers(
  self: string,
  item: RoomItem,
  shown: readonly AssignmentItemShare[],
  left: readonly AssignmentItemShare[],
): boolean {
  const now = shown.filter(({ participantId }) => participantId !== self);
  const then = left.filter(({ participantId }) => participantId !== self);
  if (item.splitMode === "per_unit") return sameShares(now, then);
  return now.length === then.length && now.every(({ participantId }) => ticksOf(then, participantId) > 0);
}

function ownEdit(
  self: string,
  item: RoomItem,
  shown: readonly AssignmentItemShare[],
  free: number,
  { before, after }: UndoItem,
): ItemEdit | null {
  const earlier = ticksOf(before.shares, self);
  const held = ticksOf(shown, self);
  const expected = ticksOf(after.shares, self);
  if (hasSeveralUnits(item.quantityMilliunits)) {
    return held === expected && held !== earlier && earlier - held <= free
      ? { kind: "units", steps: { [self]: earlier - held } }
      : null;
  }
  if (earlier === 0) {
    return expected > 0 && held > 0 ? { kind: "members", changes: { [self]: false } } : null;
  }
  if (expected > 0 || held > 0 || !sameOthers(self, item, shown, after.shares)) return null;
  const rejoin: ItemEdit = { kind: "members", changes: { [self]: true }, expected: item.revision, taking: true };
  if (item.splitMode === "shared") return rejoin;
  if (earlier > free) return null;
  return earlier === free ? rejoin : { kind: "units", steps: { [self]: earlier } };
}

export function undoAction(action: UndoAction, screen: RoomOnScreen): UndoResult {
  const { view, edits } = screen;
  const { room } = applyItemEdits(view, edits);
  const changes = action.items.flatMap((undone): ItemChange[] => {
    const item = room.items.find(({ id }) => id === undone.itemId);
    if (!item) return [];
    const shown = itemShares(room, item.id);
    const edit =
      view.role === "host"
        ? hostEdit(screen, item, shown, undone)
        : ownEdit(view.room.selfParticipantId, item, shown, freeTicks(room, item), undone);
    return edit ? [{ itemId: item.id, edit }] : [];
  });
  return { changes, skipped: action.items.length - changes.length };
}
