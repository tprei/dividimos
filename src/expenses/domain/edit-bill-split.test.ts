import { describe, expect, it } from "vitest";
import { percentagesOfParts } from "@/expenses/domain/edit-bill-split";

describe("percentagesOfParts", () => {
  it.each([
    ["whole percentages", [1333, 1167, 833], [4000, 3500, 2500]],
    ["quarters of a total that does not divide by four", [103, 103, 103, 102], [2500, 2500, 2500, 2500]],
    ["one tenth of a percent", [852, 5961], [1250, 8750]],
    ["one person typed and the rest shared evenly", [1738, 1352, 1352, 1351], [3000, 2334, 2333, 2333]],
    ["an even split", [1931, 1931, 1931], [3334, 3333, 3333]],
    ["cents typed as a percentage", [1100, 2200], [3333, 6667]],
    ["one person alone", [777], [10_000]],
    ["nothing for who has no part", [0, 1650, 1900, 1400], [0, 3334, 3838, 2828]],
  ])("finds %s", (_name, parts, percentages) => {
    expect(percentagesOfParts(parts)).toEqual(percentages);
  });

  it("stays as close as two decimals allow when no percentage gives the exact cents", () => {
    expect(percentagesOfParts([1_234_567, 8_765_432])).toEqual([1235, 8765]);
  });

  it("has no answer when nobody has a part", () => {
    expect(percentagesOfParts([])).toBeNull();
    expect(percentagesOfParts([0, 0])).toBeNull();
  });
});
