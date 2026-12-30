import { describe, expect, it } from "vitest";
import { pickRows, unownedCents, type PickRow } from "@/rooms/domain/pick-rows";
import type { PickTarget } from "@/rooms/domain/pick-line";
import type { RoomClaim, RoomView } from "@/rooms/domain/room";
import { projectRoomMoney } from "@/rooms/domain/room-preview";
import { fixtureClaim, fixtureItem, fixtureRoom, guestRoomView, hostRoomView } from "@/test/room-domain-fixtures";

const pizza = fixtureItem("pizza", 0, { totalPriceCents: 1_000, unitPriceCents: 1_000 });

function money(view: RoomView) {
  const projection = projectRoomMoney(view.room);
  if (!projection.ok) throw new Error("fixture does not project");
  return projection.value;
}

function singleRow(view: RoomView, target: PickTarget, openItemId: string | null = null) {
  const [row] = pickRows(view, money(view), target, openItemId);
  if (row.kind !== "single") throw new Error("expected a single row");
  return row;
}

function tallyRow(view: RoomView, target: PickTarget): Extract<PickRow, { kind: "tally" }> {
  const [row] = pickRows(view, money(view), target);
  if (row.kind !== "tally") throw new Error("expected a tally row");
  return row;
}

const host = (claims: RoomClaim[]) => hostRoomView(fixtureRoom({ items: [pizza], claims }));
const guest = (claims: RoomClaim[]) => guestRoomView(fixtureRoom({ items: [pizza], claims }));
const thirds = [
  fixtureClaim("pizza", "ana", 40_000),
  fixtureClaim("pizza", "bia", 40_000),
  fixtureClaim("pizza", "caio", 40_000),
];
const halves = [fixtureClaim("pizza", "ana", 60_000), fixtureClaim("pizza", "bia", 60_000)];

describe("shared unit", () => {
  it("opens instead of changing when the lit people are already among two or more", () => {
    expect(singleRow(host(halves), ["ana"])).toMatchObject({ action: "open", group: { kind: "closed" } });
    expect(singleRow(host(thirds), ["ana", "bia"])).toMatchObject({ action: "open", group: { kind: "closed" } });
  });

  it("still adds whoever is missing, and lets a guest leave", () => {
    expect(singleRow(host(halves), ["ana", "caio"]).action).toBe("add");
    expect(singleRow(guest(halves), ["bia"]).action).toBe("remove");
  });

  it("is not openable with one holder or on a guest's phone", () => {
    expect(singleRow(host([fixtureClaim("pizza", "ana")]), ["ana"]).group).toBeNull();
    expect(singleRow(guest(halves), ["bia"]).group).toBeNull();
  });

  it("groups a line of several units saved as one shared item, and never a real tally", () => {
    const held = [fixtureClaim("coca", "ana", 180_000), fixtureClaim("coca", "bia", 180_000)];
    const rowOf = (splitMode: "shared" | "per_unit") => {
      const coca = fixtureItem("coca", 0, {
        quantityMilliunits: 3_000,
        totalPriceCents: 1_800,
        unitPriceCents: 600,
        splitMode,
      });
      const view = hostRoomView(fixtureRoom({ items: [coca], claims: held }));
      return pickRows(view, money(view), ["ana"])[0];
    };

    expect(rowOf("shared")).toMatchObject({ kind: "single", action: "open", group: { kind: "closed" } });
    expect(rowOf("per_unit")).toMatchObject({ kind: "tally", units: 3 });
  });

  it("shows what each pays while open", () => {
    expect(singleRow(host(halves), ["ana", "bia"], "pizza").group).toEqual({
      kind: "open",
      even: true,
      people: [
        { participantId: "ana", ticks: 60_000, cents: 500 },
        { participantId: "bia", ticks: 60_000, cents: 500 },
      ],
    });
  });

  it("rings the face only while exactly one person is lit and nothing is open", () => {
    const marked = (target: PickTarget, openItemId: string | null = null) =>
      singleRow(host(halves), target, openItemId).holders.faces.map((face) => face.marked);

    expect(marked(["bia"])).toEqual([false, true]);
    expect(marked(["ana", "bia"])).toEqual([false, false]);
    expect(marked(["bia"], "pizza")).toEqual([false, false]);
  });
});

describe("own amount", () => {
  it("is the guest's cents on the lines they are on", () => {
    expect(singleRow(guest(thirds), ["bia"]).ownCents).toBe(333);
    expect(singleRow(guest([fixtureClaim("pizza", "ana")]), ["bia"]).ownCents).toBeNull();
  });

  it("is never shown to the host", () => {
    expect(singleRow(host(thirds), ["ana"]).ownCents).toBeNull();
  });
});

describe("unownedCents", () => {
  it("makes people and unowned add up to the bill total", () => {
    const items = [pizza, fixtureItem("agua", 1, { totalPriceCents: 700, unitPriceCents: 700 })];
    const view = hostRoomView(
      fixtureRoom({ items, claims: thirds, serviceFeeBasisPoints: 1_000, fixedFeeCents: 5, totalCents: 1_875 }),
    );
    expect(unownedCents(money(view))).toBe(770);
  });
});

describe("free shares", () => {
  const beers = fixtureItem("chopp", 0, { quantityMilliunits: 8_000, splitMode: "per_unit" });
  const counted = (claims: RoomClaim[]) => hostRoomView(fixtureRoom({ items: [beers], claims }));

  it("exposes what nobody owns on a partly owned item", () => {
    const item = fixtureItem("pizza", 0, { totalPriceCents: 9_000, unitPriceCents: 9_000, splitMode: "per_unit" });
    const view = hostRoomView(fixtureRoom({ items: [item], claims: [fixtureClaim("pizza", "ana", 84_000)] }));

    expect(singleRow(view, ["ana"])).toMatchObject({ freeCents: 2_700, hasFree: true });
  });

  it("shows no free dot and names every owner when fractions fill a tally", () => {
    const row = tallyRow(
      counted([
        fixtureClaim("chopp", "ana", 880_000),
        fixtureClaim("chopp", "bia", 40_000),
        fixtureClaim("chopp", "caio", 40_000),
      ]),
      ["ana", "bia", "caio"],
    );

    expect(row.strip.map((unit) => unit.hasFree)).toEqual([false, false, false, false, false, false, false, false]);
    expect(row.holders.faces.map((face) => face.participantId)).toEqual(["ana", "bia", "caio"]);
    expect(row.canAdd).toBe(false);
  });

  it("counts units only when one person is lit", () => {
    const view = counted([fixtureClaim("chopp", "ana", 540_000)]);

    expect(tallyRow(view, ["ana"])).toMatchObject({ countLabel: "4½", canAdd: true, canTake: true });
    expect(tallyRow(view, ["ana", "bia"])).toMatchObject({ countLabel: null, canTake: false });
  });
});
