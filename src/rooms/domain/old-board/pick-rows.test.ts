import { describe, expect, it } from "vitest";
import { pickRows, unownedCents, type PickRow } from "@/rooms/domain/old-board/pick-rows";
import type { PickTarget } from "@/rooms/domain/old-board/pick-line";
import type { RoomClaim, RoomView } from "@/rooms/domain/room";
import { projectRoomMoney } from "@/rooms/domain/room-preview";
import { fixtureClaim, fixtureItem, fixtureRoom, guestRoomView, hostRoomView } from "@/test/room-domain-fixtures";

const pizza = fixtureItem("pizza", 0, { totalPriceCents: 1_000, unitPriceCents: 1_000 });
const everyone: PickTarget = { kind: "everyone" };
const person = (participantId: string): PickTarget => ({ kind: "person", participantId });

function money(view: RoomView) {
  const projection = projectRoomMoney(view.room);
  if (!projection.ok) throw new Error("fixture does not project");
  return projection.value;
}

function singleRow(view: RoomView, target: PickTarget): Extract<PickRow, { kind: "single" }> {
  const [row] = pickRows(view, money(view), target);
  if (row.kind !== "single") throw new Error("expected a single row");
  return row;
}

const host = (claims: RoomClaim[]) => hostRoomView(fixtureRoom({ items: [pizza], claims }));
const thirds = [
  fixtureClaim("pizza", "ana", 40_000),
  fixtureClaim("pizza", "bia", 40_000),
  fixtureClaim("pizza", "caio", 40_000),
];
const halves = [fixtureClaim("pizza", "ana", 60_000), fixtureClaim("pizza", "bia", 60_000)];

describe("share text", () => {
  it("is the chosen person's amount", () => {
    expect(singleRow(host(thirds), person("bia")).share).toEqual({ cents: 333, participantId: "bia" });
  });

  it("is hidden for a person without a part or an item with one owner", () => {
    expect(singleRow(host(halves), person("caio")).share).toBeNull();
    expect(singleRow(host([fixtureClaim("pizza", "ana")]), person("ana")).share).toBeNull();
  });

  it("is one amount each when everyone picks and all pay the same", () => {
    expect(singleRow(host(halves), everyone).share).toEqual({ cents: 500, participantId: null });
  });

  it("is the viewer's own when everyone picks and amounts differ", () => {
    expect(singleRow(host(thirds), everyone).share).toEqual({ cents: 334, participantId: "ana" });
  });
});

describe("sliders", () => {
  it("offers the sliders only to the host with two people", () => {
    expect(singleRow(host(halves), everyone).split).toEqual({
      even: true,
      people: [
        { participantId: "ana", cents: 500, percent: 50, parts: 1 },
        { participantId: "bia", cents: 500, percent: 50, parts: 1 },
      ],
    });
    expect(singleRow(host([fixtureClaim("pizza", "ana")]), everyone).split).toBeNull();
    const guest = guestRoomView(fixtureRoom({ items: [pizza], claims: halves }));
    expect(singleRow(guest, person("bia")).split).toBeNull();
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
  it("exposes what nobody owns on a partly owned item", () => {
    const item = fixtureItem("pizza", 0, { totalPriceCents: 9_000, unitPriceCents: 9_000, splitMode: "per_unit" });
    const view = hostRoomView(fixtureRoom({ items: [item], claims: [fixtureClaim("pizza", "ana", 84_000)] }));

    expect(singleRow(view, person("ana"))).toMatchObject({ freeCents: 2_700, hasFree: true });
  });

  it("shows no free slot and names every owner when fractions fill a tally", () => {
    const beers = fixtureItem("chopp", 0, { quantityMilliunits: 8_000, splitMode: "per_unit" });
    const view = hostRoomView(
      fixtureRoom({
        items: [beers],
        claims: [
          fixtureClaim("chopp", "ana", 880_000),
          fixtureClaim("chopp", "bia", 40_000),
          fixtureClaim("chopp", "caio", 40_000),
        ],
      }),
    );
    const [row] = pickRows(view, money(view), everyone);
    if (row.kind !== "tally") throw new Error("expected a tally row");

    expect(row.freeSlots).toBe(0);
    expect(row.strip).toHaveLength(8);
    expect(row.holders.faces.map((face) => face.participantId)).toEqual(["ana", "bia", "caio"]);
  });
});
