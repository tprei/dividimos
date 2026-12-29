import { describe, expect, it } from "vitest";
import { pickLine, pickUnit, stepTally, undoDivision, type PickTarget } from "@/rooms/domain/old-board/pick-line";
import type { RoomClaim, RoomItem } from "@/rooms/domain/room";
import { fixtureClaim, fixtureItem, fixtureRoom, guestRoomView, hostRoomView } from "@/test/room-domain-fixtures";

const bia: PickTarget = { kind: "person", participantId: "bia" };
const everyone: PickTarget = { kind: "everyone" };
const pizza = fixtureItem("pizza", 0);
const units = ["coca-1", "coca-2", "coca-3"].map((id, ordinal) => fixtureItem(id, ordinal, { description: "Coca" }));
const chopp = fixtureItem("chopp", 0, { revision: 4, quantityMilliunits: 3_000, splitMode: "per_unit" });
const allThree = (itemId: string) => [
  fixtureClaim(itemId, "ana", 40_000),
  fixtureClaim(itemId, "bia", 40_000),
  fixtureClaim(itemId, "caio", 40_000),
];
const members = (itemId: string, changes: Record<string, boolean>) => ({ itemId, edit: { kind: "members", changes } });
const change = (...changes: unknown[]) => ({ kind: "change", changes });
const all = { ana: true, bia: true, caio: true };
const none = { ana: false, bia: false, caio: false };

function view(items: RoomItem[], claims: RoomClaim[] = []) {
  return hostRoomView(fixtureRoom({ items, claims }));
}

describe("single line", () => {
  const pick = (claims: RoomClaim[], target: PickTarget) =>
    pickLine(view([pizza], claims), { kind: "single", item: pizza }, target);

  it("joins the person to it", () => {
    expect(pick([fixtureClaim("pizza", "ana")], bia)).toEqual(change(members("pizza", { bia: true })));
  });

  it("takes the person out of it", () => {
    expect(pick([fixtureClaim("pizza", "bia")], bia)).toEqual(change(members("pizza", { bia: false })));
  });

  it("gives it to everyone", () => {
    expect(pick([fixtureClaim("pizza", "bia")], everyone)).toEqual(change(members("pizza", all)));
  });

  it("clears it when everyone has it", () => {
    expect(pick(allThree("pizza"), everyone)).toEqual(change(members("pizza", none)));
  });
});

describe("units line", () => {
  const pick = (claims: RoomClaim[], target: PickTarget) =>
    pickLine(view(units, claims), { kind: "units", items: units }, target);

  it("takes the first free unit even when the person has one", () => {
    expect(pick([fixtureClaim("coca-1", "bia")], bia)).toEqual(
      change({
        itemId: "coca-2",
        edit: { kind: "members", changes: { bia: true }, whole: { participantId: "bia", revision: 1 } },
      }),
    );
  });

  it("joins the unit with fewest people, the first on ties", () => {
    const claims = [
      fixtureClaim("coca-1", "ana", 60_000),
      fixtureClaim("coca-1", "caio", 60_000),
      fixtureClaim("coca-2", "ana"),
      fixtureClaim("coca-3", "caio"),
    ];
    expect(pick(claims, bia)).toEqual(change(members("coca-2", { bia: true })));
  });

  it("leaves every unit of the person when none is free", () => {
    const claims = [fixtureClaim("coca-1", "bia"), fixtureClaim("coca-2", "ana"), fixtureClaim("coca-3", "bia")];
    expect(pick(claims, bia)).toEqual(change(members("coca-1", { bia: false }), members("coca-3", { bia: false })));
  });

  it("gives every unit to everyone", () => {
    expect(pick(allThree("coca-1"), everyone)).toEqual(change(members("coca-2", all), members("coca-3", all)));
  });

  it("clears all units when everyone already has them", () => {
    const claims = units.flatMap((unit) => allThree(unit.id));
    expect(pick(claims, everyone)).toEqual(change(...units.map((unit) => members(unit.id, none))));
  });

  it("toggles one face for the person", () => {
    expect(pickUnit(view(units, [fixtureClaim("coca-2", "bia")]), units[1], bia)).toEqual(
      change(members("coca-2", { bia: false })),
    );
  });

  it("toggles one face for everyone", () => {
    expect(pickUnit(view(units), units[1], everyone)).toEqual(change(members("coca-2", all)));
  });

  it("refuses a guest on a full per unit item", () => {
    const item = { ...pizza, splitMode: "per_unit" as const };
    const guest = guestRoomView(fixtureRoom({ items: [item], claims: [fixtureClaim("pizza", "ana")] }));
    expect(pickUnit(guest, item, bia)).toEqual({ kind: "refused", reason: "divided" });
  });
});

describe("tally line", () => {
  const line = { kind: "tally", item: chopp, units: 3 } as const;
  const pick = (claims: RoomClaim[], target: PickTarget) => pickLine(view([chopp], claims), line, target);
  const step = (claims: RoomClaim[], direction: 1 | -1) => stepTally(view([chopp], claims), chopp, "bia", direction);
  const unitsOf = (ticks: number) => change({ itemId: "chopp", edit: { kind: "units", steps: { bia: ticks } } });
  const split = (shares: Array<[string, number]>) =>
    change({
      itemId: "chopp",
      edit: { kind: "split", revision: 4, shares: shares.map(([participantId, ticks]) => ({ participantId, ticks })) },
    });
  const refused = { kind: "refused", reason: "none_left" };

  it("adds one unit on the row or plus", () => {
    expect(pick([fixtureClaim("chopp", "bia")], bia)).toEqual(unitsOf(120_000));
    expect(step([fixtureClaim("chopp", "bia")], 1)).toEqual(unitsOf(120_000));
  });

  it("adds only the free remainder", () => {
    expect(step([fixtureClaim("chopp", "ana", 300_000)], 1)).toEqual(unitsOf(60_000));
  });

  it("takes one unit off without going below zero", () => {
    expect(step([fixtureClaim("chopp", "bia", 240_000)], -1)).toEqual(unitsOf(-120_000));
    expect(step([fixtureClaim("chopp", "bia", 60_000)], -1)).toEqual(unitsOf(-60_000));
  });

  it("refuses when nothing is free", () => {
    expect(pick([fixtureClaim("chopp", "ana", 360_000)], bia)).toEqual(refused);
  });

  it("divides the free units among everyone", () => {
    expect(pick([fixtureClaim("chopp", "ana")], everyone)).toEqual(
      split([["ana", 200_000], ["bia", 80_000], ["caio", 80_000]]),
    );
  });

  it("clears it when nothing is free and everyone has a part", () => {
    expect(pick([fixtureClaim("chopp", "ana"), fixtureClaim("chopp", "bia"), fixtureClaim("chopp", "caio")], everyone))
      .toEqual(split([]));
  });

  it("refuses everyone when nothing is free and someone has no part", () => {
    expect(pick([fixtureClaim("chopp", "ana", 360_000)], everyone)).toEqual(refused);
  });
});

describe("undoDivision", () => {
  it("skips items someone touched when undoing", () => {
    const counted = { ...chopp, id: "chopp", ordinal: 1 };
    const water = fixtureItem("agua", 2);
    const before = fixtureRoom({
      items: [pizza, counted, water],
      claims: [fixtureClaim("pizza", "ana"), fixtureClaim("chopp", "ana")],
    });
    const after = fixtureRoom({
      items: [{ ...pizza, revision: 2 }, { ...counted, revision: 5 }, { ...water, revision: 2 }],
      claims: [...allThree("pizza"), fixtureClaim("chopp", "ana", 360_000), ...allThree("agua")],
    });
    const now = { ...after, items: [after.items[0], after.items[1], { ...water, revision: 3 }] };

    expect(undoDivision(before, after, now, ["pizza", "chopp", "agua"], [])).toEqual({
      changes: [
        members("pizza", { bia: false, caio: false }),
        { itemId: "chopp", edit: { kind: "split", revision: 5, shares: [{ participantId: "ana", ticks: 120_000 }] } },
      ],
      skipped: 1,
    });
  });

  it("leaves alone an item with a tap that has not been saved", () => {
    const before = fixtureRoom({ items: [pizza] });
    const after = fixtureRoom({ items: [{ ...pizza, revision: 2 }], claims: allThree("pizza") });

    expect(undoDivision(before, after, after, ["pizza"], ["pizza"])).toEqual({ changes: [], skipped: 1 });
  });
});
