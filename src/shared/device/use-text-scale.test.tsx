import { Capacitor } from "@capacitor/core";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTextScale } from "./use-text-scale";

function measureAs(height: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 12, height));
}

const marked = () => document.documentElement.hasAttribute("data-large-text");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

describe("useTextScale on the iPhone app", () => {
  function systemBodyText(px: number) {
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("ios");
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: `${px}px` } as CSSStyleDeclaration);
    measureAs(16);
  }

  it("follows a larger system text size, up to one and a half times", () => {
    systemBodyText(23);
    const first = renderHook(() => useTextScale());
    expect(document.documentElement.style.fontSize).toBe("135%");
    first.unmount();
    expect(document.documentElement.style.fontSize).toBe("");

    systemBodyText(53);
    renderHook(() => useTextScale());
    expect(document.documentElement.style.fontSize).toBe("150%");
  });

  it("keeps the normal size at the default and smaller settings", () => {
    systemBodyText(14);
    renderHook(() => useTextScale());
    expect(document.documentElement.style.fontSize).toBe("");
  });
});
