import { describe, expect, it } from "vitest";

import { ROOM_TICKS_PER_MILLIUNIT, ROOM_TICKS_PER_UNIT } from "@/lib/assignment-room-money";
import {
  changedShares,
  isEvenSplit,
  percentToTicks,
  shareToPercent,
  splitTicksEvenly,
  partsOf,
  ticksForParts,
} from "@/lib/assignment-room-split";
import type { AssignmentItemShare } from "@/types/assignment-room";

const CAPACITY = ROOM_TICKS_PER_UNIT;

function share(participantId: string, ticks: number): AssignmentItemShare {
  return { participantId, ticks };
}

describe("splitTicksEvenly", () => {
  it("splits one unit seven ways with the first remainder people one tick ahead", () => {
    const ids = ["p1", "p2", "p3", "p4", "p5", "p6", "p7"];
    const shares = splitTicksEvenly(CAPACITY, ids);

    expect(shares.map((s) => s.participantId)).toEqual(ids);
    expect(shares.reduce((sum, s) => sum + s.ticks, 0)).toBe(120_000);
    expect(shares[6]).toEqual(share("p7", 17_142));
    for (let i = 0; i < 120_000 % 7; i++) {
      expect(shares[i].ticks).toBe(17_143);
    }
  });

  it("returns no shares for no people", () => {
    expect(splitTicksEvenly(CAPACITY, [])).toEqual([]);
  });

  it("rejects duplicate participant ids", () => {
    expect(() => splitTicksEvenly(CAPACITY, ["p1", "p1"])).toThrow(RangeError);
  });
});

describe("shareToPercent & percentToTicks", () => {
  it("round trips 0, 33, and 100 percent", () => {
    for (const percent of [0, 33, 100]) {
      expect(shareToPercent(CAPACITY, percentToTicks(CAPACITY, percent))).toBe(
        percent,
      );
    }
  });

  it("maps 100 percent to the whole capacity of a weighed line", () => {
    const capacity = 1_237 * ROOM_TICKS_PER_MILLIUNIT;
    expect(percentToTicks(capacity, 100)).toBe(capacity);
  });

  it("rejects non-integer and out-of-range percents", () => {
    expect(() => percentToTicks(CAPACITY, 33.5)).toThrow(RangeError);
    expect(() => percentToTicks(CAPACITY, -1)).toThrow(RangeError);
    expect(() => percentToTicks(CAPACITY, 101)).toThrow(RangeError);
  });
});

describe("changedShares", () => {
  it("zeroes a person dropped from the draft and omits unchanged people", () => {
    const saved = [share("ana", 40_000), share("bruno", 40_000), share("carla", 40_000)];
    const draft = [share("ana", 40_000), share("bruno", 40_000)];

    expect(changedShares(saved, draft)).toEqual([share("carla", 0)]);
  });

  it("reports new and retuned people in draft order first", () => {
    const saved = [share("bruno", 40_000)];
    const draft = [share("carla", 30_000), share("bruno", 90_000)];

    expect(changedShares(saved, draft)).toEqual([
      share("carla", 30_000),
      share("bruno", 90_000),
    ]);
  });
});

describe("isEvenSplit", () => {
  it("accepts the seven-way remainder split", () => {
    const shares = splitTicksEvenly(CAPACITY, ["p1", "p2", "p3", "p4", "p5", "p6", "p7"]);
    expect(isEvenSplit(CAPACITY, shares)).toBe(true);
  });

  it("rejects a 60/40 split and a partial split", () => {
    expect(isEvenSplit(1_000, [share("a", 600), share("b", 400)])).toBe(false);
    expect(isEvenSplit(CAPACITY, [share("a", 60_000)])).toBe(false);
  });
});

describe("partsOf and ticksForParts", () => {
  it("reads uneven ticks back as small whole parts", () => {
    const shares = ticksForParts(120_000, ["a", "b", "c"], [1, 2, 1]);
    expect(shares.map(({ ticks }) => ticks)).toEqual([30_000, 60_000, 30_000]);
    expect(partsOf(shares)).toEqual([1, 2, 1]);
  });

  it("hands leftover ticks to the first people so the item stays whole", () => {
    const shares = ticksForParts(120_000, ["a", "b", "c"], [1, 1, 5]);
    expect(shares.reduce((sum, share) => sum + share.ticks, 0)).toBe(120_000);
  });
});
