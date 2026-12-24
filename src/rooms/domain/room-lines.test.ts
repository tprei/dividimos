import { describe, expect, it } from "vitest";
import { mergeUnitLines, roomItemsFromReceipt, roomLines } from "@/rooms/domain/room-lines";
import { fixtureItem } from "@/test/room-domain-fixtures";

const coke = { description: "Diet Coke", quantityMilliunits: 3_000, unitPriceCents: 600, totalPriceCents: 1_800 };
const oneCoke = { description: "Diet Coke", quantityMilliunits: 1_000, unitPriceCents: 600, totalPriceCents: 600 };

describe("roomItemsFromReceipt", () => {
  it("opens three identical one-unit items for three units", () => {
    const one = { ...oneCoke, splitMode: "shared" };
    expect(roomItemsFromReceipt([coke], [null])).toEqual([one, one, one]);
  });

  it("keeps seven units as one count", () => {
    const seven = { ...coke, quantityMilliunits: 7_000, totalPriceCents: 4_200 };
    expect(roomItemsFromReceipt([seven], ["per_unit"])).toEqual([{ ...seven, splitMode: "per_unit" }]);
  });

  it("keeps a shared line of three as one item", () => {
    expect(roomItemsFromReceipt([coke], ["shared"])).toEqual([{ ...coke, splitMode: "shared" }]);
  });

  it("makes a weighed line one shared item", () => {
    const weighed = { description: "Queijo", quantityMilliunits: 350, unitPriceCents: 12_990, totalPriceCents: 4_547 };
    expect(roomItemsFromReceipt([weighed], ["per_unit"])).toEqual([{ ...weighed, splitMode: "shared" }]);
  });

  it("keeps lines whole when units would pass one hundred items", () => {
    const lines = Array.from({ length: 34 }, () => coke);
    const items = roomItemsFromReceipt(lines, []);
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
