import { describe, expect, it } from "vitest";
import { halfCents, moveOnRuler, rulerLabel, rulerStep, snapToRuler } from "./amount-ruler-steps";

describe("rulerStep", () => {
  it.each([
    [150, 1],
    [2_000, 10],
    [9_999, 50],
    [17_238, 100],
    [29_999, 100],
    [99_000, 500],
    [99_999_999, 500_000],
  ])("keeps %i cents within 300 ticks of %i", (maxCents, step) => {
    expect(rulerStep(maxCents)).toBe(step);
    expect(maxCents / step).toBeLessThanOrEqual(300);
  });
});

describe("snapToRuler", () => {
  it("lands on whole ticks", () => {
    expect(snapToRuler(5_040, 17_238)).toBe(5_000);
    expect(snapToRuler(5_060, 17_238)).toBe(5_100);
  });

  it("catches on the exact half and on the exact whole", () => {
    expect(snapToRuler(8_500, 17_238)).toBe(8_619);
    expect(snapToRuler(8_750, 17_238)).toBe(8_619);
    expect(snapToRuler(17_100, 17_238)).toBe(17_238);
  });

  it("never goes below one tick or above the whole", () => {
    expect(snapToRuler(-500, 17_238)).toBe(100);
    expect(snapToRuler(20_000, 17_238)).toBe(17_238);
  });

  it("leaves tiny amounts without a half", () => {
    expect(snapToRuler(75, 150)).toBe(75);
    expect(snapToRuler(74, 150)).toBe(74);
  });
});

describe("moveOnRuler", () => {
  it("goes to the neighbouring tick from an amount between two", () => {
    expect(moveOnRuler(5_037, 1, 17_238)).toBe(5_100);
    expect(moveOnRuler(5_037, -1, 17_238)).toBe(5_000);
    expect(moveOnRuler(5_000, -1, 17_238)).toBe(4_900);
  });

  it("stops at both ends", () => {
    expect(moveOnRuler(17_238, 1, 17_238)).toBe(17_238);
    expect(moveOnRuler(17_238, -1, 17_238)).toBe(17_200);
    expect(moveOnRuler(100, -10, 17_238)).toBe(100);
  });
});

it("rounds half up so two halves cover an odd amount", () => {
  expect(halfCents(17_239)).toBe(8_620);
});

it("captions ticks in reais", () => {
  expect(rulerLabel(120_000)).toBe("1.200");
  expect(rulerLabel(50)).toBe("0,50");
});
