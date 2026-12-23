import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { useReducedMotion } from "framer-motion";
import type * as FramerMotion from "framer-motion";
import { AnimatedCheckmark } from "./animated-checkmark";

vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof FramerMotion>()),
  useReducedMotion: vi.fn(() => false),
}));

describe("AnimatedCheckmark", () => {
  it("draws the ring and the tick when reduced motion is off", () => {
    vi.mocked(useReducedMotion).mockReturnValue(false);

    const { container } = render(<AnimatedCheckmark />);

    expect(container.querySelector("circle")).toHaveAttribute("stroke-dasharray", "0 1");
    expect(container.querySelector("path")).toHaveAttribute("stroke-dasharray", "0 1");
  });

  it("shows the finished check without a draw when reduced motion is on", () => {
    vi.mocked(useReducedMotion).mockReturnValue(true);

    const { container } = render(<AnimatedCheckmark />);

    expect(container.querySelector("circle")).not.toHaveAttribute("stroke-dasharray");
    expect(container.querySelector("path")).not.toHaveAttribute("stroke-dasharray");
  });

  it("keeps the finished check after hydrating server markup", () => {
    vi.mocked(useReducedMotion).mockReturnValue(true);
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(<AnimatedCheckmark />);
    document.body.append(container);

    render(<AnimatedCheckmark />, { container, hydrate: true });

    expect(container.querySelector("circle")).not.toHaveAttribute("stroke-dasharray");
    expect(container.querySelector("path")).not.toHaveAttribute("stroke-dasharray");
  });
});
