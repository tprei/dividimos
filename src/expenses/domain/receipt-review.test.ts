import { describe, expect, it } from "vitest";
import type { ScannedReceipt } from "./receipt";
import { combinedRow, reviewRows, roomModes, separatedRows, withSplitMode } from "./receipt-review";

const receipt: ScannedReceipt = {
  merchant: "Bar do Zé",
  items: [
    { description: "Cerveja", quantity: 2, unitPriceCents: 1200, totalCents: 2400, splitMode: "shared" },
    { description: "Picanha", quantity: 1, unitPriceCents: 4500, totalCents: 4500, splitMode: "per_unit" },
    { description: "Cerveja", quantity: 3, unitPriceCents: 1200, totalCents: 3600, splitMode: "per_unit" },
    { description: "Suco", quantity: 2, unitPriceCents: 800, totalCents: 1600 },
  ],
  serviceFeeBasisPoints: 0,
  fixedFeesCents: 0,
  totalCents: 12100,
};

describe("roomModes", () => {
  it("shares lines without several units and defaults the others to per unit", () => {
    expect(roomModes(reviewRows(receipt))).toEqual(["shared", "shared", "per_unit", "per_unit"]);
  });

  it("uses a mode changed by hand", () => {
    const [beer] = reviewRows(receipt);

    expect(roomModes([withSplitMode(beer, "per_unit")])).toEqual(["per_unit"]);
  });
});

describe("combined rows", () => {
  it("keeps the first line's mode", () => {
    const [first, , third] = reviewRows(receipt);

    expect(roomModes([combinedRow([first, third])])).toEqual(["shared"]);
  });

  it("gives every separated line the combined row's mode", () => {
    const [first, , third] = reviewRows(receipt);
    const separated = separatedRows(withSplitMode(combinedRow([first, third]), "per_unit"));

    expect(separated.map((row) => row.origin)).toEqual([0, 2]);
    expect(roomModes(separated)).toEqual(["per_unit", "per_unit"]);
  });
});
