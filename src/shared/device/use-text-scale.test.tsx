import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTextScale } from "./use-text-scale";

function measureAs(height: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 12, height));
}

const marked = () => document.documentElement.hasAttribute("data-large-text");

afterEach(() => vi.restoreAllMocks());

describe("useTextScale", () => {
  it("leaves the page alone at the default and slightly larger sizes", () => {
    measureAs(18);
    renderHook(() => useTextScale());
    expect(marked()).toBe(false);
  });

  it("marks the page from 1.25 times the default size, until it unmounts", () => {
    measureAs(20);
    const { unmount } = renderHook(() => useTextScale());
    expect(marked()).toBe(true);
    unmount();
    expect(marked()).toBe(false);
    expect(document.body.querySelector("span")).toBeNull();
  });
});
