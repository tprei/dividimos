import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchOnScreen } from "./on-screen";

const HEIGHT = 200;

function placedAt(top: number) {
  const element = document.createElement("div");
  const place = { top };
  element.getBoundingClientRect = () => new DOMRect(0, place.top, 100, HEIGHT);
  return { element, place };
}

function scroll() {
  window.dispatchEvent(new Event("scroll"));
  vi.advanceTimersByTime(100);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("innerHeight", 800);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("watchOnScreen", () => {
  it("tells once when an element comes near and again when it leaves", () => {
    const { element, place } = placedAt(2_000);
    const told: boolean[] = [];
    const stop = watchOnScreen(element, { margin: 600 }, (shown) => told.push(shown));
    vi.advanceTimersByTime(100);
    expect(told).toEqual([false]);

    place.top = 1_399;
    scroll();
    scroll();
    expect(told).toEqual([false, true]);

    place.top = -801;
    scroll();
    expect(told).toEqual([false, true, false]);
    stop();
  });

  it("waits for the asked share of the element", () => {
    const { element, place } = placedAt(740);
    const told: boolean[] = [];
    const stop = watchOnScreen(element, { share: 0.35 }, (shown) => told.push(shown));
    vi.advanceTimersByTime(100);
    expect(told).toEqual([false]);

    place.top = 729;
    scroll();
    expect(told).toEqual([false, true]);
    stop();
  });

  it("goes quiet after it is stopped", () => {
    const { element, place } = placedAt(2_000);
    const told: boolean[] = [];
    const stop = watchOnScreen(element, {}, (shown) => told.push(shown));
    vi.advanceTimersByTime(100);
    stop();
    place.top = 0;
    scroll();
    expect(told).toEqual([false]);
  });
});
