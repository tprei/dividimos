import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrandMark } from "@/shared/ui/brand-mark";

const POSES: Record<string, string> = {
  logo: "none",
  flat: "matrix(0, 1, -1, 0, 0, 0)",
  even: "matrix(0, 1, -1, 0, 0, -4.1)",
  done: "matrix(0.67, 0.6, -0.6, 0.67, 1.6, 0)",
  tilted: "matrix(0.98, -0.17, 0.17, 0.98, 0, 0)",
  fallen: "matrix(0, 0.8, -0.86, 0, 0, 7.5)",
  offline: "matrix(0, 0.01, -0.01, 0, 0, 7.5)",
};

let onScreen: string | null = null;
const cancel = vi.fn();
const animate = vi.fn<(keyframes: PropertyIndexedKeyframes) => { cancel: () => void }>(() => ({ cancel }));

function mark(container: HTMLElement): SVGSVGElement {
  const svg = container.querySelector<SVGSVGElement>('[data-slot="brand-mark"]');
  if (!svg) throw new Error("the mark did not render");
  return svg;
}

function framesOf(call: number): unknown {
  return animate.mock.calls[call]?.[0].transform;
}

beforeEach(() => {
  onScreen = null;
  animate.mockClear();
  cancel.mockClear();
  Object.defineProperty(SVGElement.prototype, "animate", { configurable: true, value: animate });
  vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
    const state = element.closest<SVGElement>("[data-state]")?.dataset.state ?? "logo";
    const transform = onScreen ?? POSES[state];
    onScreen = null;
    return { transform } as CSSStyleDeclaration;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(SVGElement.prototype, "animate");
});

describe("BrandMark", () => {
  it("shows its first state without moving", () => {
    const { container } = render(<BrandMark state="working" />);
    expect(mark(container)).toHaveAttribute("data-state", "working");
    expect(animate).not.toHaveBeenCalled();
  });

  it("starts a change from the pose on screen, not from the old state's first frame", () => {
    const { container, rerender } = render(<BrandMark state="logo" />);
    onScreen = "matrix(0.5, 0.5, -0.5, 0.5, 0, 0)";
    rerender(<BrandMark state="done" />);
    expect(mark(container)).toHaveAttribute("data-state", "done");
    expect(framesOf(0)).toEqual(["matrix(0.5, 0.5, -0.5, 0.5, 0, 0)", "matrix(0.67, 0.6, -0.6, 0.67, 1.6, 0)"]);
  });

  it("lays the bar flat before splitting it into the equals sign", () => {
    const { rerender } = render(<BrandMark state="logo" />);
    rerender(<BrandMark state="even" />);
    expect(framesOf(0)).toEqual(["none", "matrix(0, 1, -1, 0, 0, 0)", "matrix(0, 1, -1, 0, 0, -4.1)"]);
  });

  it("tips the bar over and lands it before it bends into a frown", () => {
    const { rerender } = render(<BrandMark state="logo" />);
    rerender(<BrandMark state="offline" />);
    expect(framesOf(0)).toEqual([
      "none",
      "matrix(0.98, -0.17, 0.17, 0.98, 0, 0)",
      "matrix(0, 0.8, -0.86, 0, 0, 7.5)",
      "matrix(0, 0.01, -0.01, 0, 0, 7.5)",
    ]);
  });

  it("mounts in one state and morphs into the other when it has a starting point", () => {
    const { container } = render(<BrandMark from="logo" state="done" />);
    expect(mark(container)).toHaveAttribute("data-state", "done");
    expect(framesOf(0)).toEqual(["none", "matrix(0.67, 0.6, -0.6, 0.67, 1.6, 0)"]);
  });

  it("drops the change it was making when a newer one arrives", () => {
    const { container, rerender } = render(<BrandMark state="logo" />);
    rerender(<BrandMark state="done" />);
    const started = animate.mock.calls.length;
    rerender(<BrandMark state="logo" />);
    expect(cancel).toHaveBeenCalledTimes(started);
    expect(mark(container)).toHaveAttribute("data-state", "logo");
  });

  it("jumps straight to the new state when reduced motion is on", () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => ({ matches: query.includes("reduce") }) as MediaQueryList,
    );
    const { container, rerender } = render(<BrandMark state="logo" />);
    rerender(<BrandMark state="offline" />);
    expect(mark(container)).toHaveAttribute("data-state", "offline");
    expect(animate).not.toHaveBeenCalled();
  });
});
