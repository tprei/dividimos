import { describe, expect, it } from "vitest";
import { swipeTarget } from "./use-tab-swipe";

const TABS = ["saldos", "contas", "membros"] as const;
const still = { x: 0, y: 0 };

describe("swipeTarget", () => {
  it("moves to the neighbouring tab in the swipe direction", () => {
    expect(swipeTarget(TABS, "saldos", { offset: { x: -80, y: 4 }, velocity: still })).toBe("contas");
    expect(swipeTarget(TABS, "membros", { offset: { x: 80, y: 4 }, velocity: still })).toBe("contas");
  });

  it("accepts a short fast flick", () => {
    expect(swipeTarget(TABS, "contas", { offset: { x: -24, y: 0 }, velocity: { x: -900, y: 0 } })).toBe("membros");
  });

  it("ignores vertical scrolls, short drags and swipes past either end", () => {
    expect(swipeTarget(TABS, "saldos", { offset: { x: -80, y: 120 }, velocity: still })).toBeNull();
    expect(swipeTarget(TABS, "saldos", { offset: { x: -30, y: 0 }, velocity: still })).toBeNull();
    expect(swipeTarget(TABS, "saldos", { offset: { x: 80, y: 0 }, velocity: still })).toBeNull();
    expect(swipeTarget(TABS, "membros", { offset: { x: -80, y: 0 }, velocity: still })).toBeNull();
  });
});
