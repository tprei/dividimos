import { act, fireEvent, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useHoldHint } from "./use-hold-hint";

type Chance = Parameters<typeof useHoldHint>[0];

const HOME: Chance = { userId: "user-1", ready: true, clear: true };
const TOUR_DONE = "dividimos_tour_completed_user-1";
const HINT_SEEN = "dividimos_hold_hint_seen_user-1";

const renderHint = (chance: Partial<Chance> = {}) =>
  renderHook((props: Chance) => useHoldHint(props), { initialProps: { ...HOME, ...chance } });

describe("useHoldHint", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(TOUR_DONE, "true");
  });

  it("shows once to someone who had the tour before, until the next tap", () => {
    const { result, unmount } = renderHint();
    expect(result.current.showing).toBe(true);
    expect(localStorage.getItem(HINT_SEEN)).toBe("true");

    fireEvent.click(document.body);
    expect(result.current.showing).toBe(false);
    unmount();

    expect(renderHint().result.current.showing).toBe(false);
  });

  it("leaves a new account to its tour", () => {
    localStorage.clear();
    const { result, rerender } = renderHint();
    localStorage.setItem(TOUR_DONE, "true");
    rerender(HOME);

    expect(result.current.showing).toBe(false);
    expect(localStorage.getItem(HINT_SEEN)).toBeNull();
  });

  it("waits, unseen, for Início to load and be free", () => {
    const { result, rerender } = renderHint({ ready: false });
    expect(result.current.showing).toBe(false);
    rerender({ ...HOME, clear: false });
    expect(result.current.showing).toBe(false);
    expect(localStorage.getItem(HINT_SEEN)).toBeNull();

    rerender(HOME);
    expect(result.current.showing).toBe(true);
  });

  it("stays on through a refresh and ends for good on another screen", () => {
    const { result, rerender } = renderHint();
    rerender({ ...HOME, ready: false });
    expect(result.current.showing).toBe(true);

    rerender({ ...HOME, clear: false });
    rerender(HOME);
    expect(result.current.showing).toBe(false);
  });

  it.each([
    ["on another screen", { clear: false }],
    ["before the account was read", { userId: null }],
  ])("never teaches the hold to someone who already used it %s", (_where, chance) => {
    const { result, rerender } = renderHint(chance);
    act(() => result.current.onHeld());
    rerender(HOME);

    expect(result.current.showing).toBe(false);
    expect(localStorage.getItem(HINT_SEEN)).toBe("true");
  });

  it("stays away when another tab showed it first", () => {
    const { result, rerender } = renderHint({ clear: false });
    localStorage.setItem(HINT_SEEN, "true");
    rerender(HOME);

    expect(result.current.showing).toBe(false);
  });
});
