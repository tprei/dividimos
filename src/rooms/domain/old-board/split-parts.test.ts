import { describe, expect, it } from "vitest";
import { pairSplit, partsOf, splitByParts } from "@/rooms/domain/old-board/split-parts";

const shares = (...ticks: number[]) => ticks.map((held, index) => ({ participantId: `p${index}`, ticks: held }));

describe("split parts", () => {
  it("keeps the item whole at every percent", () => {
    for (let percent = 0; percent <= 100; percent += 1) {
      const [first, second] = pairSplit(120_120, shares(60_060, 60_060), "p0", percent);
      expect(first.ticks + second.ticks).toBe(120_120);
      expect(first.ticks).toBeGreaterThanOrEqual(6_006);
      expect(second.ticks).toBeGreaterThanOrEqual(6_006);
    }
  });

  it("reads one and two parts back from saved shares", () => {
    expect(partsOf(shares(40_000, 80_000))).toEqual([1, 2]);
    expect(partsOf(splitByParts(120_000, ["a", "b", "c"], [2, 1, 2]))).toEqual([2, 1, 2]);
  });

  it("gives odd ticks to the first people", () => {
    expect(splitByParts(100, ["a", "b", "c"], [1, 1, 1])).toEqual([
      { participantId: "a", ticks: 34 },
      { participantId: "b", ticks: 33 },
      { participantId: "c", ticks: 33 },
    ]);
  });
});
