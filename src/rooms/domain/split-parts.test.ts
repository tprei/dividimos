import { describe, expect, it } from "vitest";
import { setSplitShare } from "@/expenses/domain/split-balance";
import {
  basisPointsToTicks,
  groupShares,
  groupSplit,
  pairSplit,
  sameShares,
  ticksToBasisPoints,
} from "@/rooms/domain/split-parts";

const shares = (...ticks: number[]) => ticks.map((held, index) => ({ participantId: `p${index}`, ticks: held }));

describe("pairSplit", () => {
  it("keeps the item whole at every percent", () => {
    for (let percent = 0; percent <= 100; percent += 1) {
      const [first, second] = pairSplit(120_120, shares(60_060, 60_060), "p0", percent);
      expect(first.ticks + second.ticks).toBe(120_120);
      expect(first.ticks).toBeGreaterThanOrEqual(6_006);
      expect(second.ticks).toBeGreaterThanOrEqual(6_006);
    }
  });
});

describe("groupSplit", () => {
  it("keeps exact thirds as they are", () => {
    expect(groupShares(groupSplit(120_000, shares(40_000, 40_000, 40_000)))).toEqual(shares(40_000, 40_000, 40_000));
  });

  it("gives the others the rest equally when one person moves", () => {
    const split = groupSplit(120_000, shares(40_000, 40_000, 40_000));
    const above = setSplitShare(split.above, "p0", 60_000 - split.least);

    expect(groupShares({ ...split, above })).toEqual(shares(60_000, 30_000, 30_000));
  });
});

describe("conversions", () => {
  it("turns ticks into basis points of the unit and back", () => {
    expect(ticksToBasisPoints(120_000, 40_000)).toBe(3_333);
    expect(basisPointsToTicks(120_000, 2_500)).toBe(30_000);
  });

  it("tells shares apart by person and ticks", () => {
    expect(sameShares(shares(1, 2), shares(1, 2))).toBe(true);
    expect(sameShares(shares(1, 2), shares(2, 1))).toBe(false);
    expect(sameShares(shares(1), shares(1, 2))).toBe(false);
  });
});
