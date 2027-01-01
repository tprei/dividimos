import { describe, expect, it } from "vitest";
import { BROKEN_CIRCLE, linesIn, linesPath } from "./broken-circle";

describe.each(Object.entries(BROKEN_CIRCLE))("the %s broken circle", (_, lines) => {
  it("goes all the way around once, with a gap after every line", () => {
    lines.forEach(({ startDegrees, sweepDegrees }, index) => {
      const next = lines[index + 1]?.startDegrees ?? 360;
      expect(next - startDegrees - sweepDegrees).toBeGreaterThanOrEqual(9);
      expect(next - startDegrees - sweepDegrees).toBeLessThanOrEqual(26);
    });
  });

  it("shares every line out between two halves", () => {
    const right = linesIn(lines, { startDegrees: 0, sweepDegrees: 180 });
    const left = linesIn(lines, { startDegrees: 180, sweepDegrees: 180 });
    expect(right.size + left.size).toBe(lines.length);
    expect([...right].filter((line) => left.has(line))).toEqual([]);
    expect(linesIn(lines, { startDegrees: 0, sweepDegrees: 360 }).size).toBe(lines.length);
  });

  it("still has a line for a part too small to hold one", () => {
    for (let startDegrees = 0; startDegrees < 360; startDegrees += 15) {
      expect(linesIn(lines, { startDegrees, sweepDegrees: 1 }).size).toBe(1);
    }
  });
});

it("draws the lines on the edge of the box, starting at the top", () => {
  const quarter = { startDegrees: 0, sweepDegrees: 90 };
  expect(linesPath([quarter], 44, 2)).toBe("M22.00 1.00A21 21 0 0 1 43.00 22.00");
});
