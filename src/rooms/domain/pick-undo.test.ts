import { describe, expect, it } from "vitest";
import { applyItemEdits, itemShares, mergeItemEdit, type ItemEdits } from "@/rooms/domain/item-edits";
import { pickUnit, repeatOnLine, type ItemChange } from "@/rooms/domain/pick-line";
import { recordAction, undoAction, type RoomOnScreen, type UndoAction } from "@/rooms/domain/pick-undo";
import type { RoomClaim, RoomItem, RoomView } from "@/rooms/domain/room";
import { fixtureClaim, fixtureItem, fixtureRoom, guestRoomView, hostRoomView } from "@/test/room-domain-fixtures";

const pizza = fixtureItem("pizza", 0);
const water = fixtureItem("agua", 1);
const chopp = fixtureItem("chopp", 0, { quantityMilliunits: 12_000, splitMode: "per_unit" });

function screenOf(
  items: RoomItem[],
  claims: RoomClaim[],
  as: (room: ReturnType<typeof fixtureRoom>) => RoomView = hostRoomView,
) {
  return { view: as(fixtureRoom({ items, claims })), edits: {} };
}

function edited({ view, edits }: RoomOnScreen, changes: readonly ItemChange[]): RoomOnScreen {
  let next: ItemEdits = edits;
  for (const { itemId, edit } of changes) {
    const item = view.room.items.find(({ id }) => id === itemId);
    const server = item && { item, shares: itemShares(view.room, itemId) };
    next = { ...next, [itemId]: mergeItemEdit(next[itemId], edit, server) };
  }
  return { view, edits: next };
}

function saved({ view, edits }: RoomOnScreen): RoomOnScreen {
  return { view: applyItemEdits(view, edits), edits: {} };
}

function act(history: readonly UndoAction[], screen: RoomOnScreen, changes: ItemChange[], drag: string | null = null) {
  const after = edited(screen, changes);
  const itemIds = changes.map(({ itemId }) => itemId);
  return { screen: after, history: recordAction(history, screen, after, itemIds, drag) };
}

function takeBack(history: readonly UndoAction[], screen: RoomOnScreen) {
  const { changes, skipped } = undoAction(history[history.length - 1], screen);
  return { screen: edited(screen, changes), history: history.slice(0, -1), changes, skipped };
}

function shown({ view, edits }: RoomOnScreen, itemId: string): Record<string, number> {
  const { room } = applyItemEdits(view, edits);
  return Object.fromEntries(itemShares(room, itemId).map(({ participantId, ticks }) => [participantId, ticks]));
}

const members = (itemId: string, changes: Record<string, boolean>): ItemChange => ({
  itemId,
  edit: { kind: "members", changes },
});

const split = (itemId: string, shares: Record<string, number>): ItemChange => ({
  itemId,
  edit: {
    kind: "split",
    revision: 1,
    shares: Object.entries(shares).map(([participantId, ticks]) => ({ participantId, ticks })),
  },
});

describe("host undo", () => {
  it.each([
    ["while the save is on the way", (screen: RoomOnScreen) => screen],
    ["after it landed", saved],
  ])("gives a shared unit back to its one owner %s", (_, settle) => {
    const start = screenOf([pizza], [fixtureClaim("pizza", "ana")]);
    const tapped = act([], start, [members("pizza", { ana: true, caio: true })]);
    expect(shown(tapped.screen, "pizza")).toEqual({ ana: 60_000, caio: 60_000 });

    const undone = takeBack(tapped.history, settle(tapped.screen));

    expect(shown(undone.screen, "pizza")).toEqual({ ana: 120_000 });
    expect(undone.skipped).toBe(0);
  });

  it("leaves an item nobody had untaken again", () => {
    const tapped = act([], screenOf([pizza], []), [members("pizza", { ana: true, bia: true })]);

    expect(shown(takeBack(tapped.history, saved(tapped.screen)).screen, "pizza")).toEqual({});
  });

  it("gives back uneven parts after somebody joined and equal parts were set", () => {
    const item = { ...pizza, splitMode: "per_unit" as const };
    const start = screenOf([item], [fixtureClaim("pizza", "ana", 30_000), fixtureClaim("pizza", "bia", 90_000)]);
    const joined = act([], start, [members("pizza", { caio: true })]);
    expect(shown(joined.screen, "pizza")).toEqual({ ana: 40_000, bia: 40_000, caio: 40_000 });

    const undone = takeBack(joined.history, saved(joined.screen));

    expect(shown(undone.screen, "pizza")).toEqual({ ana: 30_000, bia: 90_000 });
    expect(undone.changes).toEqual([
      {
        itemId: "pizza",
        edit: {
          kind: "split",
          revision: 1,
          shares: [
            { participantId: "ana", ticks: 30_000 },
            { participantId: "bia", ticks: 90_000 },
          ],
        },
      },
    ]);
  });

  it("takes a repeat over 11 free beers back as one action", () => {
    const start = screenOf([chopp], [fixtureClaim("chopp", "ana", 120_000)]);
    const picked = repeatOnLine(start.view, { kind: "tally", item: chopp, units: 12 }, ["bia"]);
    if (picked.kind !== "change") expect.fail("repeat was refused");
    const repeated = act([], start, picked.changes);
    expect(shown(repeated.screen, "chopp")).toEqual({ ana: 120_000, bia: 1_320_000 });
    expect(repeated.history).toHaveLength(1);

    const undone = takeBack(repeated.history, saved(repeated.screen));

    expect(shown(undone.screen, "chopp")).toEqual({ ana: 120_000 });
  });

  it("skips an item another person changed and restores the others", () => {
    const tapped = act([], screenOf([pizza, water], []), [
      members("pizza", { ana: true }),
      members("agua", { ana: true }),
    ]);
    const meanwhile = edited(saved(tapped.screen), [members("agua", { bia: true })]);

    const undone = takeBack(tapped.history, saved(meanwhile));

    expect(shown(undone.screen, "pizza")).toEqual({});
    expect(shown(undone.screen, "agua")).toEqual({ ana: 60_000, bia: 60_000 });
    expect(undone.skipped).toBe(1);
  });

  it("skips an action whose save was rolled back", () => {
    const start = screenOf([pizza], [fixtureClaim("pizza", "ana")]);
    const tapped = act([], start, [members("pizza", { bia: true })]);

    const undone = takeBack(tapped.history, start);

    expect(undone.changes).toEqual([]);
    expect(undone.skipped).toBe(1);
  });

  it("takes two actions back one at a time", () => {
    const first = act([], screenOf([pizza], []), [members("pizza", { ana: true })]);
    const second = act(first.history, first.screen, [members("pizza", { bia: true })]);

    const once = takeBack(second.history, second.screen);
    expect(shown(once.screen, "pizza")).toEqual({ ana: 120_000 });
    const twice = takeBack(once.history, once.screen);
    expect(shown(twice.screen, "pizza")).toEqual({});
  });

  it("treats slider changes in a row as one action", () => {
    const start = screenOf([pizza], [fixtureClaim("pizza", "ana", 60_000), fixtureClaim("pizza", "bia", 60_000)]);
    const moved = act([], start, [split("pizza", { ana: 72_000, bia: 48_000 })], "pizza");
    const further = act(moved.history, moved.screen, [split("pizza", { ana: 90_000, bia: 30_000 })], "pizza");

    expect(further.history).toHaveLength(1);
    expect(shown(takeBack(further.history, saved(further.screen)).screen, "pizza")).toEqual({
      ana: 60_000,
      bia: 60_000,
    });
  });

  it("drops the oldest action on the 21st", () => {
    const items = Array.from({ length: 21 }, (_, index) => fixtureItem(`item-${index}`, index));
    let state = { screen: screenOf(items, []) as RoomOnScreen, history: [] as readonly UndoAction[] };
    for (const { id } of items) state = act(state.history, state.screen, [members(id, { ana: true })]);

    expect(state.history).toHaveLength(20);
    expect(state.history[0].items[0].itemId).toBe("item-1");
    expect(state.history[19].items[0].itemId).toBe("item-20");
  });
});

describe("host undo of a split", () => {
  it("skips a split the server has already moved past", () => {
    const halves = [fixtureClaim("pizza", "ana", 60_000), fixtureClaim("pizza", "bia", 60_000)];
    const dragged = act([], screenOf([pizza], halves), [split("pizza", { ana: 84_000, bia: 36_000 })]);
    const bumped = screenOf([{ ...pizza, revision: 2 }], [fixtureClaim("pizza", "ana")]);

    const undone = takeBack(dragged.history, { view: bumped.view, edits: dragged.screen.edits });

    expect(undone.changes).toEqual([]);
    expect(undone.skipped).toBe(1);
  });
});

describe("participant undo", () => {
  it("takes only themselves off somebody's unit, even after another person joined", () => {
    const start = screenOf([pizza], [fixtureClaim("pizza", "ana")], guestRoomView);
    const picked = pickUnit(start.view, pizza, ["bia"]);
    if (picked.kind !== "change") expect.fail("join was refused");
    const joined = act([], start, picked.changes);
    expect(shown(joined.screen, "pizza")).toEqual({ ana: 60_000, bia: 60_000 });
    const meanwhile = screenOf(
      [pizza],
      [
        fixtureClaim("pizza", "ana", 40_000),
        fixtureClaim("pizza", "bia", 40_000),
        fixtureClaim("pizza", "caio", 40_000),
      ],
      guestRoomView,
    );

    const undone = takeBack(joined.history, meanwhile);

    expect(undone.changes).toEqual([members("pizza", { bia: false })]);
    expect(shown(undone.screen, "pizza")).toEqual({ ana: 60_000, caio: 60_000 });
  });

  it("gives back only the units they added to a tally", () => {
    const start = screenOf([chopp], [fixtureClaim("chopp", "bia", 120_000)], guestRoomView);
    const added = act([], start, [{ itemId: "chopp", edit: { kind: "units", steps: { bia: 240_000 } } }]);
    expect(shown(added.screen, "chopp")).toEqual({ bia: 360_000 });

    expect(shown(takeBack(added.history, added.screen).screen, "chopp")).toEqual({ bia: 120_000 });
  });

  it("skips putting them back on a unit somebody else took", () => {
    const start = screenOf([pizza], [fixtureClaim("pizza", "bia")], guestRoomView);
    const left = act([], start, [members("pizza", { bia: false })]);

    const undone = takeBack(left.history, screenOf([pizza], [fixtureClaim("pizza", "caio")], guestRoomView));

    expect(undone.changes).toEqual([]);
    expect(undone.skipped).toBe(1);
  });

  it("puts them back while the others are still the ones they left", () => {
    const halves = [fixtureClaim("pizza", "ana", 60_000), fixtureClaim("pizza", "bia", 60_000)];
    const start = screenOf([pizza], halves, guestRoomView);
    const left = act([], start, [members("pizza", { bia: false })]);

    const undone = takeBack(left.history, saved(left.screen));

    expect(shown(undone.screen, "pizza")).toEqual({ ana: 60_000, bia: 60_000 });
    expect(undone.changes).toEqual([
      { itemId: "pizza", edit: { kind: "members", changes: { bia: true }, expected: 1, taking: true } },
    ]);
  });

  it("takes them off a unit the host split unevenly after they joined", () => {
    const start = screenOf([pizza], [], guestRoomView);
    const joined = act([], start, [members("pizza", { bia: true })]);
    const uneven = screenOf(
      [{ ...pizza, splitMode: "per_unit" }],
      [fixtureClaim("pizza", "ana", 90_000), fixtureClaim("pizza", "bia", 30_000)],
      guestRoomView,
    );

    const undone = takeBack(joined.history, uneven);

    expect(shown(undone.screen, "pizza")).toEqual({ ana: 90_000 });
    expect(undone.skipped).toBe(0);
  });

  it("skips rejoining an item somebody filled meanwhile", () => {
    const item = { ...pizza, splitMode: "per_unit" as const };
    const start = screenOf([item], [fixtureClaim("pizza", "bia", 120_000)], guestRoomView);
    const left = act([], start, [members("pizza", { bia: false })]);

    const undone = takeBack(left.history, screenOf([item], [fixtureClaim("pizza", "ana", 120_000)], guestRoomView));

    expect(undone.changes).toEqual([]);
    expect(undone.skipped).toBe(1);
  });
});
