import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScreenSlide } from "@/shell/ui/frame/screen-slide";

const animate = vi.fn<(keyframes: Keyframe[]) => void>();

beforeEach(() => {
  animate.mockClear();
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, "animate");
});

function startsFrom(): unknown {
  return animate.mock.calls[0]?.[0][0]?.transform;
}

function go(from: string, to: string): void {
  const { rerender } = render(<ScreenSlide pathname={from}>tela</ScreenSlide>);
  rerender(<ScreenSlide pathname={to}>tela</ScreenSlide>);
}

describe("ScreenSlide", () => {
  it("brings a screen that opens from another in from the right", () => {
    go("/app/groups", "/app/groups/g1");
    expect(startsFrom()).toBe("translateX(18%)");
  });

  it("brings the previous screen back in from the left", () => {
    go("/app/groups/g1/chat", "/app/groups/g1");
    expect(startsFrom()).toBe("translateX(-18%)");
  });

  it("swaps tabs in place", () => {
    go("/app", "/app/bill/new");
    expect(animate).not.toHaveBeenCalled();
  });

  it("stays put after a swipe that already moved the page", () => {
    const { rerender } = render(<ScreenSlide pathname="/app/groups/g1">tela</ScreenSlide>);
    window.history.pushState(null, "", "/app/groups");
    const swipe = new PopStateEvent("popstate");
    Object.defineProperty(swipe, "hasUAVisualTransition", { value: true });
    window.dispatchEvent(swipe);
    rerender(<ScreenSlide pathname="/app/groups">tela</ScreenSlide>);
    expect(animate).not.toHaveBeenCalled();
  });

  it("does not move when reduced motion is on", () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => ({ matches: query.includes("reduce") }) as MediaQueryList,
    );
    go("/app/groups", "/app/groups/g1");
    expect(animate).not.toHaveBeenCalled();
  });
});
