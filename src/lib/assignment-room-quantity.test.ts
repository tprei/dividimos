import { describe, expect, it } from "vitest";
import {
  claimQuantityLabel,
  claimStepperFor,
  formatRoomTicks,
  isPartialUnitClaim,
} from "./assignment-room-quantity";

describe("isPartialUnitClaim", () => {
  it("flags only claims that are not whole units", () => {
    expect(isPartialUnitClaim(60_000)).toBe(true);
    expect(isPartialUnitClaim(120_001)).toBe(true);
    expect(isPartialUnitClaim(0)).toBe(false);
    expect(isPartialUnitClaim(120_000)).toBe(false);
    expect(isPartialUnitClaim(240_000)).toBe(false);
  });
});

describe("formatRoomTicks", () => {
  it("names common fractions of one item instead of rounding them", () => {
    expect(formatRoomTicks(60_000)).toBe("1/2");
    expect(formatRoomTicks(40_000)).toBe("1/3");
    expect(formatRoomTicks(80_000)).toBe("2/3");
    expect(formatRoomTicks(30_000)).toBe("1/4");
    expect(formatRoomTicks(24_000)).toBe("1/5");
  });

  it("uses decimal text once the quantity passes one item", () => {
    expect(formatRoomTicks(0)).toBe("0");
    expect(formatRoomTicks(120_000)).toBe("1");
    expect(formatRoomTicks(360_000)).toBe("3");
    expect(formatRoomTicks(180_000)).toBe("1,5");
    expect(formatRoomTicks(120)).toBe("0,001");
  });

  it("prints a below-unit fraction only when the value lands on one", () => {
    expect(formatRoomTicks(17_142)).toBe("1/7");
    expect(formatRoomTicks(17_143)).toBe("1/7");
    expect(formatRoomTicks(40_400)).toBe("≈0,34");
  });

  it("never prints a leftover as zero", () => {
    expect(formatRoomTicks(40)).toBe("<0,01");
  });

  it("keeps whole-milliunit leftovers as decimals", () => {
    expect(formatRoomTicks(44_400)).toBe("0,37");
    expect(formatRoomTicks(18_000)).toBe("0,15");
    expect(formatRoomTicks(1_200)).toBe("0,01");
  });

  it("prints exact leftovers while their denominator stays small", () => {
    expect(formatRoomTicks(64_000)).toBe("8/15");
  });

  it("approximates odd multi-unit quantities", () => {
    expect(formatRoomTicks(154_600)).toBe("≈1,29");
  });

  it("rejects tick counts a room can never hold", () => {
    expect(() => formatRoomTicks(-1)).toThrow(RangeError);
    expect(() => formatRoomTicks(1.5)).toThrow(RangeError);
    expect(() => formatRoomTicks(Number.NaN)).toThrow(RangeError);
    expect(() => formatRoomTicks(Number.MAX_SAFE_INTEGER + 2)).toThrow(
      RangeError,
    );
  });
});

describe("claimStepperFor", () => {
  it("adds one whole unit at a time when nothing is held", () => {
    expect(
      claimStepperFor({ quantityMilliunits: 20_000, savedTicks: 0, availableTicks: 2_400_000 }),
    ).toEqual({
      wholeUnits: true,
      minusTicks: null,
      plusTicks: 120_000,
      parts: [
        { kind: "half", ticks: 60_000, disabled: false, selected: false },
        { kind: "third", ticks: 40_000, disabled: false, selected: false },
        { kind: "quarter", ticks: 30_000, disabled: false, selected: false },
      ],
    });
  });

  it("steps down and up across the whole units already held", () => {
    expect(
      claimStepperFor({ quantityMilliunits: 20_000, savedTicks: 240_000, availableTicks: 2_160_000 }),
    ).toEqual({
      wholeUnits: true,
      minusTicks: 120_000,
      plusTicks: 360_000,
      parts: [
        { kind: "half", ticks: 60_000, disabled: false, selected: false },
        { kind: "third", ticks: 40_000, disabled: false, selected: false },
        { kind: "quarter", ticks: 30_000, disabled: false, selected: false },
      ],
    });
  });

  it("moves from a part to one unit with plus and to zero with minus", () => {
    expect(
      claimStepperFor({ quantityMilliunits: 20_000, savedTicks: 60_000, availableTicks: 2_340_000 }),
    ).toEqual({
      wholeUnits: true,
      minusTicks: 0,
      plusTicks: 120_000,
      parts: [
        { kind: "half", ticks: 60_000, disabled: false, selected: true },
        { kind: "third", ticks: 40_000, disabled: false, selected: false },
        { kind: "quarter", ticks: 30_000, disabled: false, selected: false },
      ],
    });
  });

  it("stops plus short of a unit nobody can reach and offers the leftover", () => {
    expect(
      claimStepperFor({ quantityMilliunits: 20_000, savedTicks: 240_000, availableTicks: 100_000 }),
    ).toEqual({
      wholeUnits: true,
      minusTicks: 120_000,
      plusTicks: null,
      parts: [
        { kind: "half", ticks: 60_000, disabled: false, selected: false },
        { kind: "third", ticks: 40_000, disabled: false, selected: false },
        { kind: "quarter", ticks: 30_000, disabled: false, selected: false },
        { kind: "rest", ticks: 100_000, disabled: false, selected: false },
      ],
    });
  });

  it("disables parts larger than what is free and offers the leftover", () => {
    expect(
      claimStepperFor({ quantityMilliunits: 20_000, savedTicks: 0, availableTicks: 35_000 }),
    ).toEqual({
      wholeUnits: true,
      minusTicks: null,
      plusTicks: null,
      parts: [
        { kind: "half", ticks: 60_000, disabled: true, selected: false },
        { kind: "third", ticks: 40_000, disabled: true, selected: false },
        { kind: "quarter", ticks: 30_000, disabled: false, selected: false },
        { kind: "rest", ticks: 35_000, disabled: false, selected: false },
      ],
    });
  });

  it("offers the leftover of a multi-unit quantity as its own part", () => {
    expect(
      claimStepperFor({ quantityMilliunits: 3_000, savedTicks: 0, availableTicks: 320_000 }),
    ).toEqual({
      wholeUnits: true,
      minusTicks: null,
      plusTicks: 120_000,
      parts: [
        { kind: "half", ticks: 60_000, disabled: false, selected: false },
        { kind: "third", ticks: 40_000, disabled: false, selected: false },
        { kind: "quarter", ticks: 30_000, disabled: false, selected: false },
        { kind: "rest", ticks: 80_000, disabled: false, selected: false },
      ],
    });
  });

  it("moves a single line between zero and the whole line", () => {
    expect(
      claimStepperFor({ quantityMilliunits: 350, savedTicks: 0, availableTicks: 42_000 }),
    ).toEqual({
      wholeUnits: false,
      minusTicks: null,
      plusTicks: 42_000,
      parts: [
        { kind: "half", ticks: 21_000, disabled: false, selected: false },
        { kind: "third", ticks: 14_000, disabled: false, selected: false },
        { kind: "quarter", ticks: 10_500, disabled: false, selected: false },
      ],
    });
  });

  it("offers the rest of a single line only when part of it is taken", () => {
    expect(
      claimStepperFor({ quantityMilliunits: 1_000, savedTicks: 0, availableTicks: 80_000 }),
    ).toEqual({
      wholeUnits: false,
      minusTicks: null,
      plusTicks: null,
      parts: [
        { kind: "half", ticks: 60_000, disabled: false, selected: false },
        { kind: "third", ticks: 40_000, disabled: false, selected: false },
        { kind: "quarter", ticks: 30_000, disabled: false, selected: false },
        { kind: "rest", ticks: 80_000, disabled: false, selected: false },
      ],
    });
  });

  it("offers no rest for a single line whose free quantity is one whole unit", () => {
    expect(
      claimStepperFor({ quantityMilliunits: 1_500, savedTicks: 0, availableTicks: 120_000 }),
    ).toEqual({
      wholeUnits: false,
      minusTicks: null,
      plusTicks: null,
      parts: [
        { kind: "half", ticks: 90_000, disabled: false, selected: false },
        { kind: "third", ticks: 60_000, disabled: false, selected: false },
        { kind: "quarter", ticks: 45_000, disabled: false, selected: false },
      ],
    });
  });

  it("selects a half of a single line and steps minus back to zero", () => {
    expect(
      claimStepperFor({ quantityMilliunits: 1_000, savedTicks: 60_000, availableTicks: 60_000 }),
    ).toEqual({
      wholeUnits: false,
      minusTicks: 0,
      plusTicks: 120_000,
      parts: [
        { kind: "half", ticks: 60_000, disabled: false, selected: true },
        { kind: "third", ticks: 40_000, disabled: false, selected: false },
        { kind: "quarter", ticks: 30_000, disabled: false, selected: false },
      ],
    });
  });
});

describe("claimQuantityLabel", () => {
  it("distinguishes units from fractions of a single line", () => {
    expect(claimQuantityLabel(3_000, 300_000)).toBe("2,5");
    expect(claimQuantityLabel(3_000, 60_000)).toBe("0,5");
    expect(claimQuantityLabel(1_000, 120_000)).toBe("inteira");
    expect(claimQuantityLabel(1_000, 60_000)).toBe("metade");
    expect(claimQuantityLabel(1_000, 40_000)).toBe("⅓");
    expect(claimQuantityLabel(1_000, 30_000)).toBe("¼");
    expect(claimQuantityLabel(1_000, 80_000)).toBe("⅔");
    expect(claimQuantityLabel(1_000, 90_000)).toBe("¾");
    expect(claimQuantityLabel(500, 30_000)).toBe("metade");
    expect(claimQuantityLabel(1_000, 17_143)).toBe("1/7");
    expect(claimQuantityLabel(1_000, 0)).toBe("0%");
    expect(() => claimQuantityLabel(1_000, -1)).toThrow(RangeError);
  });

  it("reads shares rounded to either side of an odd cut as that fraction", () => {
    expect(claimQuantityLabel(1_000, Math.floor(120_000 / 7))).toBe("1/7");
    expect(claimQuantityLabel(1_000, Math.ceil(120_000 / 7))).toBe("1/7");
    expect(claimQuantityLabel(1_000, 26_667)).toBe("2/9");
    expect(claimQuantityLabel(1_000, 10_000)).toBe("1/12");
  });

  it("prints two fifths with its glyph", () => {
    expect(claimQuantityLabel(1_000, 48_000)).toBe("⅖");
  });

  it("falls back to a whole percent when no fraction is close", () => {
    expect(claimQuantityLabel(1_000, 44_400)).toBe("37%");
  });

  it("never reads a partial share as none or all of the item", () => {
    expect(claimQuantityLabel(1_000, 400)).toBe("<1%");
    expect(claimQuantityLabel(1_000, 119_999)).toBe(">99%");
  });
});
