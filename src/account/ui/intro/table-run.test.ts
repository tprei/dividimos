import { describe, expect, it } from "vitest";
import { firstTableRun, nextTableRun } from "./table-run";

describe("nextTableRun", () => {
  it("holds the first frame until the table is on screen", () => {
    const waiting = firstTableRun("eat");
    expect(nextTableRun(waiting, "eat", false)).toBe(waiting);
    expect(nextTableRun(waiting, "eat", true)).toEqual({ step: "eat", phase: "run", cuts: 0 });
  });

  it("carries the same table into the next step", () => {
    expect(nextTableRun({ step: "scan", phase: "run", cuts: 0 }, "pick", true)).toEqual({
      step: "pick",
      phase: "run",
      cuts: 0,
    });
  });

  it("lays the table again when the story goes back or loops", () => {
    expect(nextTableRun({ step: "settle", phase: "run", cuts: 0 }, "eat", true).cuts).toBe(1);
    expect(nextTableRun({ step: "eat", phase: "run", cuts: 2 }, "pick", true).cuts).toBe(3);
  });

  it("leaves a table someone is playing with alone", () => {
    const played = { step: "pick", phase: "done", cuts: 0 } as const;
    expect(nextTableRun(played, "pick", true)).toBe(played);
  });
});
