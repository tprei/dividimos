import { describe, expect, it } from "vitest";
import { mergeUnitLines, roomItemsFromReceipt, roomLines } from "@/rooms/domain/room-lines";
import { fixtureItem } from "@/test/room-domain-fixtures";

const coke = { description: "Diet Coke", quantityMilliunits: 3_000, unitPriceCents: 600, totalPriceCents: 1_800 };
const oneCoke = { description: "Diet Coke", quantityMilliunits: 1_000, unitPriceCents: 600, totalPriceCents: 600 };

describe("roomItemsFromReceipt", () => {
  it.each([2, 3, 4, 5, 6])("opens a line of %i units into one item each", (units) => {
    const line = { ...coke, quantityMilliunits: units * 1_000, totalPriceCents: units * 600 };
    const one = { ...oneCoke, splitMode: "shared" };

    expect(roomItemsFromReceipt([line])).toEqual(Array.from({ length: units }, () => one));
  });

  it("keeps seven units as one count", () => {
    const seven = { ...coke, quantityMilliunits: 7_000, totalPriceCents: 4_200 };
    expect(roomItemsFromReceipt([seven])).toEqual([{ ...seven, splitMode: "per_unit" }]);
  });

  it.each([350, 2_500])("keeps a quantity of %i thousandths as one shared item", (quantityMilliunits) => {
    const weighed = { description: "Queijo", quantityMilliunits, unitPriceCents: 1_000, totalPriceCents: 2_500 };
    expect(roomItemsFromReceipt([weighed])).toEqual([{ ...weighed, splitMode: "shared" }]);
  });

  it("keeps lines whole when units would pass one hundred items", () => {
    const lines = Array.from({ length: 34 }, () => coke);
    const items = roomItemsFromReceipt(lines);
    expect(items).toHaveLength(34);
    expect(items[0]).toEqual({ ...coke, splitMode: "per_unit" });
  });
});

describe("roomLines", () => {
  it("groups consecutive identical units and leaves different prices apart", () => {
    const unit = (id: string, ordinal: number, unitPriceCents: number) =>
      fixtureItem(id, ordinal, { description: "Coca", unitPriceCents, totalPriceCents: unitPriceCents });
    const counted = fixtureItem("chopp", 4, { quantityMilliunits: 8_000, splitMode: "per_unit" });
    const whole = fixtureItem("agua", 3, { quantityMilliunits: 2_000 });
    const [first, second, dearer] = [unit("a", 0, 600), unit("b", 1, 600), unit("c", 2, 700)];

    expect(roomLines([counted, dearer, second, whole, first])).toEqual([
      { kind: "units", items: [first, second] },
      { kind: "single", item: dearer },
      { kind: "single", item: whole },
      { kind: "tally", item: counted, units: 8 },
    ]);
  });
});

describe("mergeUnitLines", () => {
  it("joins unit items into one bill line and adds each person's cents", () => {
    const rice = { description: "Arroz", quantityMilliunits: 1_000, unitPriceCents: 900, totalPriceCents: 900 };
    const merged = mergeUnitLines(
      [oneCoke, oneCoke, rice],
      [
        { itemIndex: 0, participantIndex: 1, amountCents: 600 },
        { itemIndex: 1, participantIndex: 0, amountCents: 300 },
        { itemIndex: 1, participantIndex: 1, amountCents: 300 },
        { itemIndex: 2, participantIndex: 0, amountCents: 900 },
      ],
    );
    expect(merged).toEqual({
      items: [{ ...oneCoke, quantityMilliunits: 2_000, totalPriceCents: 1_200 }, rice],
      itemAssignments: [
        { itemIndex: 0, participantIndex: 0, amountCents: 300 },
        { itemIndex: 0, participantIndex: 1, amountCents: 900 },
        { itemIndex: 1, participantIndex: 0, amountCents: 900 },
      ],
    });
  });
});
