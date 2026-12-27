import { describe, expect, it } from "vitest";
import type { AssignmentRoomItem } from "@/types/assignment-room";
import { groupRoomLines, mergeUnitLines, roomItemsFromReceipt } from "./assignment-room-items";

const line = (description: string, quantity: number, unitPriceCents: number, totalCents = (quantity * unitPriceCents) / 1000) => ({
  description, quantity, unitPriceCents, totalCents,
});

describe("roomItemsFromReceipt", () => {
  it("makes one whole item per unit on a short line", () => {
    const items = roomItemsFromReceipt([line("Caipirinha", 2000, 2500)]);
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item).toMatchObject({ quantityMilliunits: 1000, totalPriceCents: 2500, splitMode: "shared" });
    }
  });

  it("keeps a long line counted", () => {
    expect(roomItemsFromReceipt([line("Cerveja", 7000, 900)])).toEqual([
      expect.objectContaining({ quantityMilliunits: 7000, splitMode: "per_unit" }),
    ]);
  });

  it("keeps a weighed line as one whole item", () => {
    expect(roomItemsFromReceipt([line("Picanha", 350, 8000)])).toEqual([
      expect.objectContaining({ quantityMilliunits: 350, splitMode: "shared" }),
    ]);
  });

  it("keeps a line counted when its total is not quantity times price", () => {
    expect(roomItemsFromReceipt([line("Suco", 3000, 333, 1000)])).toEqual([
      expect.objectContaining({ quantityMilliunits: 3000, splitMode: "per_unit" }),
    ]);
  });

  it("never goes over 100 items by expanding", () => {
    const items = roomItemsFromReceipt(Array.from({ length: 40 }, (_, index) => line(`Item ${index}`, 3000, 100)));
    expect(items.length).toBeLessThanOrEqual(100);
  });
});

const item = (id: string, ordinal: number, description: string): AssignmentRoomItem => ({
  id, ordinal, revision: 1, description, quantityMilliunits: 1000, unitPriceCents: 500, totalPriceCents: 500, splitMode: "shared",
});

describe("groupRoomLines", () => {
  it("groups neighbouring units of the same thing, in ordinal order", () => {
    const lines = groupRoomLines([item("c", 2, "Água"), item("a", 0, "Suco"), item("b", 1, "Suco")]);
    expect(lines.map((group) => group.map(({ id }) => id))).toEqual([["a", "b"], ["c"]]);
  });
});

describe("mergeUnitLines", () => {
  it("writes the units back as one bill line, keeping each person's part", () => {
    const items = [item("a", 0, "Suco"), item("b", 1, "Suco")];
    const payload = items.map(({ description, quantityMilliunits, unitPriceCents, totalPriceCents }) => ({
      description, quantityMilliunits, unitPriceCents, totalPriceCents,
    }));
    const merged = mergeUnitLines(groupRoomLines(items), ["a", "b"], payload, [
      { itemIndex: 0, participantIndex: 0, amountCents: 500 },
      { itemIndex: 1, participantIndex: 1, amountCents: 500 },
    ]);
    expect(merged.items).toEqual([expect.objectContaining({ quantityMilliunits: 2000, totalPriceCents: 1000 })]);
    expect(merged.itemAssignments.map(({ itemIndex, amountCents }) => [itemIndex, amountCents])).toEqual([[0, 500], [0, 500]]);
  });
});
