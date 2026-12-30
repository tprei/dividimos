import { describe, expect, it } from "vitest";
import { applyItemEdits, itemShares } from "@/rooms/domain/item-edits";
import {
  canTakeFromTally,
  pickLine,
  pickUnit,
  regroup,
  repeatOffer,
  repeatOnLine,
  takeFromTally,
  toggleLit,
  type Pick,
  type PickTarget,
} from "@/rooms/domain/pick-line";
import type { RoomClaim, RoomItem, RoomView } from "@/rooms/domain/room";
import type { RoomLine } from "@/rooms/domain/room-lines";
import { projectRoomMoney } from "@/rooms/domain/room-preview";
import {
  fixtureClaim,
  fixtureItem,
  fixturePerson,
  fixtureRoom,
  guestRoomView,
  hostRoomView,
} from "@/test/room-domain-fixtures";

const pizza = fixtureItem("pizza", 0);
const cokes = ["coca-1", "coca-2", "coca-3", "coca-4"].map((id, ordinal) =>
  fixtureItem(id, ordinal, { description: "Coca" }),
);
const chopp = fixtureItem("chopp", 0, { quantityMilliunits: 3_000, splitMode: "per_unit" });
const members = (itemId: string, changes: Record<string, boolean>) => ({ itemId, edit: { kind: "members", changes } });
const whole = (itemId: string, participantId: string) => ({
  itemId,
  edit: { kind: "members", changes: { [participantId]: true }, whole: { participantId, revision: 1 } },
});
const nobodyLit = { kind: "refused", reason: "nobody_lit" };
const take = (itemId: string) => ({
  itemId,
  edit: { kind: "members", changes: { ana: true, bia: true }, expected: 1, taking: true },
});

function view(items: RoomItem[], claims: RoomClaim[] = []) {
  return hostRoomView(fixtureRoom({ items, claims }));
}

function after(shown: RoomView, picked: Pick) {
  if (picked.kind !== "change") throw new Error("expected a change");
  const edits = Object.fromEntries(picked.changes.map(({ itemId, edit }) => [itemId, edit]));
  return applyItemEdits(shown, edits).room;
}

const holders = (shown: RoomView, picked: Pick, itemId: string) =>
  itemShares(after(shown, picked), itemId).map(({ participantId }) => participantId);

describe("lit people", () => {
  const room = fixtureRoom({ items: [pizza] });

  it("keeps room order when a face is turned on and drops it when turned off", () => {
    expect(toggleLit(room, ["caio"], "ana")).toEqual(["ana", "caio"]);
    expect(toggleLit(room, ["ana", "caio"], "ana")).toEqual(["caio"]);
  });

  it("drops a person who left the room", () => {
    const left = fixtureRoom({
      items: [pizza],
      participants: [fixturePerson("ana", 0), fixturePerson("bia", 1, { removed: true })],
    });

    expect(toggleLit(left, ["bia"], "ana")).toEqual(["ana"]);
  });
});

describe("tapping a unit", () => {
  const tap = (claims: RoomClaim[], target: PickTarget) => {
    const shown = view([pizza], claims);
    return holders(shown, pickUnit(shown, pizza, target), "pizza");
  };

  it("adds the one lit person who is missing and keeps who is there", () => {
    expect(tap([fixtureClaim("pizza", "bia")], ["ana"])).toEqual(["ana", "bia"]);
  });

  it("adds only the missing lit people when several are lit", () => {
    expect(tap([fixtureClaim("pizza", "bia", 60_000), fixtureClaim("pizza", "caio", 60_000)], ["ana", "bia"])).toEqual([
      "ana",
      "bia",
      "caio",
    ]);
    expect(tap([fixtureClaim("pizza", "caio")], ["ana", "bia"])).toEqual(["ana", "bia", "caio"]);
  });

  it("takes off the only holder when that person is the one lit", () => {
    expect(pickUnit(view([pizza], [fixtureClaim("pizza", "bia")]), pizza, ["bia"])).toEqual({
      kind: "change",
      adds: false,
      changes: [members("pizza", { bia: false })],
    });
  });

  it("changes nothing with no face lit", () => {
    expect(pickUnit(view([pizza]), pizza, [])).toEqual(nobodyLit);
  });

  it("refuses a guest on a full per unit item", () => {
    const item = { ...pizza, splitMode: "per_unit" as const };
    const guest = guestRoomView(fixtureRoom({ items: [item], claims: [fixtureClaim("pizza", "ana")] }));

    expect(pickUnit(guest, item, ["bia"])).toEqual({ kind: "refused", reason: "divided" });
  });

  it("splits R$ 8,50 by three into 2,84, 2,83 and 2,83 with no tick left", () => {
    const item = fixtureItem("pizza", 0, { unitPriceCents: 850, totalPriceCents: 850 });
    const shown = view([item]);
    const room = after(shown, pickUnit(shown, item, ["ana", "bia", "caio"]));
    const money = projectRoomMoney(room);
    if (!money.ok) throw new Error(money.issue.code);

    expect(itemShares(room, "pizza").map(({ ticks }) => ticks)).toEqual([40_000, 40_000, 40_000]);
    expect(money.value.byItem.pizza.remainingTicks).toBe(0);
    expect(money.value.byItem.pizza.claims.map(({ amountCents }) => amountCents)).toEqual([284, 283, 283]);
  });
});

describe("units line", () => {
  const line: RoomLine = { kind: "units", items: cokes };
  const pick = (claims: RoomClaim[], target: PickTarget) => pickLine(view(cokes, claims), line, target);

  it("gives the next free unit to one lit person even when they have one", () => {
    expect(pick([fixtureClaim("coca-1", "bia")], ["bia"])).toEqual({
      kind: "change",
      adds: true,
      changes: [whole("coca-2", "bia")],
    });
  });

  it("gives the next free unit to several lit people together", () => {
    expect(pick([fixtureClaim("coca-1", "caio")], ["ana", "bia"])).toEqual({
      kind: "change",
      adds: true,
      changes: [take("coca-2")],
    });
  });

  it("changes nothing when no unit is free", () => {
    const claims = cokes.map(({ id }) => fixtureClaim(id, "ana"));

    expect(pick(claims, ["ana"])).toEqual({ kind: "refused", reason: "units_taken" });
    expect(pick(claims, ["bia"])).toEqual({ kind: "refused", reason: "units_taken" });
  });

  it("changes nothing with no face lit", () => {
    expect(pick([], [])).toEqual(nobodyLit);
  });
});

describe("tally line", () => {
  const step = (itemId: string, steps: Record<string, number>, adds: boolean) => ({
    kind: "change",
    adds,
    changes: [{ itemId, edit: { kind: "units", steps } }],
  });
  const room = (claims: RoomClaim[]) => fixtureRoom({ items: [chopp], claims });
  const add = (claims: RoomClaim[], target: PickTarget) =>
    pickLine(view([chopp], claims), { kind: "tally", item: chopp, units: 3 }, target);

  it("adds one unit, shared equally by the lit people", () => {
    expect(add([], ["bia"])).toEqual(step("chopp", { bia: 120_000 }, true));
    expect(add([], ["ana", "bia", "caio"])).toEqual(step("chopp", { ana: 40_000, bia: 40_000, caio: 40_000 }, true));
  });

  it("adds only the free remainder and refuses when nothing is free", () => {
    expect(add([fixtureClaim("chopp", "ana", 300_000)], ["bia"])).toEqual(step("chopp", { bia: 60_000 }, true));
    expect(add([fixtureClaim("chopp", "ana", 360_000)], ["bia"])).toEqual({ kind: "refused", reason: "none_left" });
  });

  it("takes one unit, or what the person still has, off one lit person", () => {
    expect(takeFromTally(room([fixtureClaim("chopp", "bia", 240_000)]), chopp, ["bia"])).toEqual(
      step("chopp", { bia: -120_000 }, false),
    );
    expect(takeFromTally(room([fixtureClaim("chopp", "bia", 60_000)]), chopp, ["bia"])).toEqual(
      step("chopp", { bia: -60_000 }, false),
    );
  });

  it("takes a shared unit back only while every lit person holds their part", () => {
    const shared = room([fixtureClaim("chopp", "ana", 120_000), fixtureClaim("chopp", "bia", 120_000)]);

    expect(canTakeFromTally(shared, chopp, ["ana", "bia"])).toBe(true);
    expect(canTakeFromTally(shared, chopp, ["ana", "bia", "caio"])).toBe(false);
    expect(takeFromTally(shared, chopp, ["ana", "bia"])).toEqual(step("chopp", { ana: -60_000, bia: -60_000 }, false));
  });

  it("lets seven people take off every beer they added and repeated", () => {
    const seven = ["ana", "bia", "caio", "davi", "eva", "fabi", "gil"];
    const beers = fixtureItem("chopp", 0, { quantityMilliunits: 12_000, splitMode: "per_unit" });
    const line: RoomLine = { kind: "tally", item: beers, units: 12 };
    const people = seven.map((id, ordinal) => fixturePerson(id, ordinal));
    let shown = hostRoomView(fixtureRoom({ items: [beers], participants: people }));
    const apply = (picked: Pick) => {
      if (picked.kind !== "change") throw new Error("the tap was refused");
      const edits = Object.fromEntries(picked.changes.map(({ itemId, edit }) => [itemId, edit]));
      shown = hostRoomView(applyItemEdits(shown, edits).room);
    };

    apply(pickLine(shown, line, seven));
    apply(repeatOnLine(shown, line, seven));
    for (let unit = 0; unit < 11; unit += 1) apply(takeFromTally(shown.room, beers, seven));
    expect(canTakeFromTally(shown.room, beers, seven)).toBe(true);
    apply(takeFromTally(shown.room, beers, seven));

    expect(shown.room.claims).toEqual([]);
  });

  it("clears the last beer of a tally saved with the remainder shared out at once", () => {
    const beers = fixtureItem("chopp", 0, { quantityMilliunits: 12_000, splitMode: "per_unit" });
    const saved = [205_715, 205_715, 205_715, 205_714, 205_714, 205_714, 205_713];
    const seven = ["ana", "bia", "caio", "davi", "eva", "fabi", "gil"];
    const people = seven.map((id, ordinal) => fixturePerson(id, ordinal));
    const claims = seven.map((id, index) => fixtureClaim("chopp", id, saved[index]));
    let shown = hostRoomView(fixtureRoom({ items: [beers], participants: people, claims }));

    for (let unit = 0; unit < 12; unit += 1) {
      expect(canTakeFromTally(shown.room, beers, seven)).toBe(true);
      const picked = takeFromTally(shown.room, beers, seven);
      if (picked.kind !== "change") throw new Error("the tap was refused");
      const [{ itemId, edit }] = picked.changes;
      shown = hostRoomView(applyItemEdits(shown, { [itemId]: edit }).room);
    }

    expect(shown.room.claims).toEqual([]);
  });

  it("takes all the lit people hold once that is one unit or less", () => {
    const last = room([fixtureClaim("chopp", "ana", 70_000), fixtureClaim("chopp", "bia", 50_000)]);

    expect(canTakeFromTally(last, chopp, ["ana", "bia", "caio"])).toBe(true);
    expect(takeFromTally(last, chopp, ["ana", "bia", "caio"])).toEqual(
      step("chopp", { ana: -70_000, bia: -50_000 }, false),
    );
  });
});

describe("open group", () => {
  it("leaves the unit with exactly the faces now lit", () => {
    const room = fixtureRoom({ items: [pizza], claims: [fixtureClaim("pizza", "bia")] });

    expect(regroup(room, "pizza", ["ana"])).toEqual(members("pizza", { ana: true, bia: false }));
  });
});

describe("Repetir", () => {
  const pair = ["ana", "bia"];
  const onFirst = [fixtureClaim("coca-1", "ana", 60_000), fixtureClaim("coca-1", "bia", 60_000)];

  function repeat(items: RoomItem[], claims: RoomClaim[], target: PickTarget = pair) {
    const shown = view(items, claims);
    const line: RoomLine = { kind: "units", items };
    const offer = repeatOffer(shown.room, line, target);
    const picked = repeatOnLine(shown, line, target);
    return { shown, picked, offer };
  }

  it("offers the whole line when nobody is on the other units", () => {
    const { shown, picked, offer } = repeat(cokes.slice(0, 3), onFirst);

    expect(offer).toEqual({ free: 2, units: 3, wholeLine: true });
    expect(["coca-1", "coca-2", "coca-3"].map((id) => holders(shown, picked, id))).toEqual([pair, pair, pair]);
  });

  it("offers both items of a two unit line", () => {
    expect(repeat(cokes.slice(0, 2), onFirst).offer).toEqual({ free: 1, units: 2, wholeLine: true });
  });

  it("fills only the free units when other people have some", () => {
    const { shown, picked, offer } = repeat(cokes, [...onFirst, fixtureClaim("coca-2", "caio")]);

    expect(offer).toEqual({ free: 2, units: 4, wholeLine: false });
    expect(picked).toEqual({
      kind: "change",
      adds: true,
      changes: [take("coca-3"), take("coca-4")],
    });
    expect(holders(shown, picked, "coca-2")).toEqual(["caio"]);
  });

  it("offers the one free item", () => {
    const claims = [...onFirst, fixtureClaim("coca-2", "caio"), fixtureClaim("coca-3", "caio")];

    expect(repeat(cokes, claims).offer).toEqual({ free: 1, units: 4, wholeLine: false });
  });

  it("is not offered with no unit free", () => {
    const claims = [...onFirst, ...["coca-2", "coca-3", "coca-4"].map((id) => fixtureClaim(id, "caio"))];

    expect(repeat(cokes, claims).offer).toBeNull();
  });

  it("is not offered to one person for a single free unit", () => {
    expect(repeat(cokes.slice(0, 2), [fixtureClaim("coca-1", "ana")], ["ana"]).offer).toBeNull();
  });

  it("repeats a counted line without touching what others hold", () => {
    const beers = fixtureItem("chopp", 0, { quantityMilliunits: 12_000, splitMode: "per_unit" });
    const line: RoomLine = { kind: "tally", item: beers, units: 12 };
    const alone = view([beers], [fixtureClaim("chopp", "ana")]);
    const taken = view([beers], [fixtureClaim("chopp", "ana"), fixtureClaim("chopp", "caio", 240_000)]);

    expect(repeatOffer(alone.room, line, ["ana"])).toEqual({ free: 11, units: 12, wholeLine: true });
    expect(repeatOffer(taken.room, line, ["ana"])).toEqual({ free: 9, units: 12, wholeLine: false });
    expect(repeatOnLine(taken, line, ["ana"])).toEqual({
      kind: "change",
      adds: true,
      changes: [{ itemId: "chopp", edit: { kind: "units", steps: { ana: 1_080_000 } } }],
    });
  });
});
