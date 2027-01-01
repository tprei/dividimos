import { describe, it, expect, beforeEach } from "vitest";
import { pushBackHandler, runBackHandlers, __resetBackHandlerStackForTests } from "./back-handler";

let order: number[];

beforeEach(() => {
  __resetBackHandlerStackForTests();
  order = [];
});

function track(n: number, claims?: boolean) {
  return pushBackHandler(() => {
    order.push(n);
    return claims;
  });
}

describe("runBackHandlers", () => {
  it("returns false when the stack is empty", () => {
    expect(runBackHandlers()).toBe(false);
  });

  it("calls the most-recently-registered handler first", () => {
    track(1);
    track(2);

    runBackHandlers();

    expect(order).toEqual([2, 1]);
  });

  it("handler returning true stops further propagation and returns true", () => {
    track(1);
    track(2, true);

    const claimed = runBackHandlers();

    expect(claimed).toBe(true);
    expect(order).toEqual([2]);
  });

  it("handler returning void lets next handler run and returns false when none claim", () => {
    track(1);
    track(2);

    const claimed = runBackHandlers();

    expect(claimed).toBe(false);
    expect(order).toEqual([2, 1]);
  });

  it("handler returning false lets next handler run", () => {
    track(1);
    track(2, false);

    const claimed = runBackHandlers();

    expect(claimed).toBe(false);
    expect(order).toEqual([2, 1]);
  });
});

describe("pushBackHandler unregister", () => {
  it("LIFO: unregistering last handler leaves earlier ones intact", () => {
    track(1);
    const unregister2 = track(2);

    unregister2();
    runBackHandlers();

    expect(order).toEqual([1]);
  });

  it("out-of-order unregister: removing middle entry works correctly", () => {
    track(1);
    const unregister2 = track(2);
    track(3);

    unregister2();
    runBackHandlers();

    expect(order).toEqual([3, 1]);
  });

  it("calling unregister twice is safe", () => {
    track(1);
    const unregister2 = track(2);

    unregister2();
    unregister2();
    runBackHandlers();

    expect(order).toEqual([1]);
  });
});
