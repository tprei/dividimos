import { describe, expect, it } from "vitest";
import type { ReceiptItem } from "./receipt";
import { combineReceiptLines, findCombinableLines, replaceLinesByOrigin } from "./receipt-lines";

function line(description: string, unitPriceCents: number): ReceiptItem {
  return { description, quantity: 1000, unitPriceCents, totalCents: unitPriceCents, icon: "other" };
}

describe("findCombinableLines", () => {
  it("groups lines whose descriptions differ only by case", () => {
    expect(findCombinableLines([line("Cerveja", 1200), line("CERVEJA", 1200)])).toEqual([{ indexes: [0, 1] }]);
  });

  it("groups lines whose descriptions differ only by accents", () => {
    expect(findCombinableLines([line("Agua", 300), line("Água", 300)])).toEqual([{ indexes: [0, 1] }]);
  });

  it("groups lines whose descriptions differ only by spacing", () => {
    expect(findCombinableLines([line("Coca  Cola ", 800), line("Coca Cola", 800)])).toEqual([{ indexes: [0, 1] }]);
  });

  it("does not group lines with the same description and different unit prices", () => {
    expect(findCombinableLines([line("Cerveja", 1200), line("Cerveja", 1500)])).toEqual([]);
  });

  it("puts three matching lines in one group and skips lines that match nothing", () => {
    const items = [line("Cerveja", 1200), line("Pizza", 4500), line("CERVEJA", 1200), line("Cerveja ", 1200)];

    expect(findCombinableLines(items)).toEqual([{ indexes: [0, 2, 3] }]);
  });

  it("orders groups by their first index", () => {
    const items = [line("Cerveja", 1200), line("Agua", 300), line("Água", 300), line("CERVEJA", 1200)];

    expect(findCombinableLines(items)).toEqual([{ indexes: [0, 3] }, { indexes: [1, 2] }]);
  });

  it("returns no groups when no lines match", () => {
    expect(findCombinableLines([line("Cerveja", 1200), line("Pizza", 4500), line("Agua", 300)])).toEqual([]);
  });

  it("keeps a group only when its combined line total is exact", () => {
    expect(
      findCombinableLines([
        { ...line("Arroz", 8990), quantity: 350, totalCents: 3147 },
        { ...line("Arroz", 8990), quantity: 350, totalCents: 3147 },
      ]),
    ).toEqual([]);
  });

  it("groups lines whose combined line total is exact", () => {
    expect(
      findCombinableLines([
        { ...line("Pão", 1200), quantity: 2000, totalCents: 2400 },
        { ...line("Pão", 1200), quantity: 3000, totalCents: 3600 },
      ]),
    ).toEqual([{ indexes: [0, 1] }]);
  });

  it("does not group lines with a blank description", () => {
    expect(findCombinableLines([line("", 500), line("   ", 500)])).toEqual([]);
  });
});

describe("combineReceiptLines", () => {
  it("sums quantity and total and keeps unit price, description and icon from the first line", () => {
    const first: ReceiptItem = {
      description: "Cerveja",
      quantity: 2000,
      unitPriceCents: 1200,
      totalCents: 2400,
      icon: "beer",
    };
    const second: ReceiptItem = {
      description: "CERVEJA",
      quantity: 3000,
      unitPriceCents: 1200,
      totalCents: 3600,
      icon: "soda",
    };

    expect(combineReceiptLines([first, second])).toEqual({
      description: "Cerveja",
      quantity: 5000,
      unitPriceCents: 1200,
      totalCents: 6000,
      icon: "beer",
    });
  });

  it("returns an equal line when given one line", () => {
    const only: ReceiptItem = {
      description: "Água",
      quantity: 1000,
      unitPriceCents: 500,
      totalCents: 500,
      icon: "water",
    };

    expect(combineReceiptLines([only])).toEqual({
      description: "Água",
      quantity: 1000,
      unitPriceCents: 500,
      totalCents: 500,
      icon: "water",
    });
  });

  it("leaves the input lines unchanged", () => {
    const first: ReceiptItem = {
      description: "Cerveja",
      quantity: 2000,
      unitPriceCents: 1200,
      totalCents: 2400,
      icon: "beer",
    };
    const second: ReceiptItem = {
      description: "CERVEJA",
      quantity: 3000,
      unitPriceCents: 1200,
      totalCents: 3600,
      icon: "soda",
    };

    combineReceiptLines([first, second]);

    expect(first).toEqual({
      description: "Cerveja",
      quantity: 2000,
      unitPriceCents: 1200,
      totalCents: 2400,
      icon: "beer",
    });
    expect(second).toEqual({
      description: "CERVEJA",
      quantity: 3000,
      unitPriceCents: 1200,
      totalCents: 3600,
      icon: "soda",
    });
  });

  it("throws a RangeError when given no lines", () => {
    expect(() => combineReceiptLines([])).toThrow(RangeError);
  });
});

describe("replaceLinesByOrigin", () => {
  it("removes the lines at the given positions and adds the new lines in origin order", () => {
    const lines = [
      { origin: 0, label: "first" },
      { origin: 1, label: "middle" },
      { origin: 2, label: "last" },
    ];

    expect(replaceLinesByOrigin(lines, [0, 2], [{ origin: 0, label: "combined" }])).toEqual([
      { origin: 0, label: "combined" },
      { origin: 1, label: "middle" },
    ]);
  });

  it("puts restored lines back at their origin positions", () => {
    const lines = [
      { origin: 0, label: "combined" },
      { origin: 1, label: "middle" },
    ];

    expect(
      replaceLinesByOrigin(
        lines,
        [0],
        [
          { origin: 0, label: "first" },
          { origin: 2, label: "last" },
        ],
      ),
    ).toEqual([
      { origin: 0, label: "first" },
      { origin: 1, label: "middle" },
      { origin: 2, label: "last" },
    ]);
  });
});
