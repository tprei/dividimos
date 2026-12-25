import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Celebration } from "./celebration";
import { Miniature } from "./miniature";

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn<(name: string) => void>() }));
vi.mock("@/shared/device/sounds", () => ({ playSound }));

beforeEach(() => {
  playSound.mockClear();
});

async function impactOf(container: HTMLElement): Promise<Element> {
  return vi.waitFor(() => {
    const marks = container.querySelectorAll("[data-impact]");
    expect(marks).toHaveLength(1);
    return marks[0];
  });
}

describe("art with a sound", () => {
  it("plays its sound when the art lands, and only then", async () => {
    const { container } = render(<Miniature kind="cofrinho" sound="cofrinho" />);
    const impact = await impactOf(container);

    const images = [...container.querySelectorAll("img")];
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) fireEvent.animationStart(image);
    expect(playSound).not.toHaveBeenCalled();

    fireEvent.animationStart(impact);
    expect(playSound.mock.calls).toEqual([["cofrinho"]]);
  });

  it("stays silent when a screen that was hidden comes back and the animation starts over", async () => {
    const { container } = render(<Celebration kind="brinde" />);
    const impact = await impactOf(container);

    fireEvent.animationStart(impact);
    fireEvent.animationStart(impact);

    expect(playSound.mock.calls).toEqual([["brinde"]]);
  });

  it("keeps the same art silent on a screen that asked for no sound", async () => {
    const { container } = render(<Miniature kind="notinha" />);

    fireEvent.animationStart(await impactOf(container));

    expect(playSound).not.toHaveBeenCalled();
  });

  it.each([["moeda"], ["brinde"]] as const)("plays %s when the celebration lands", async (kind) => {
    const { container } = render(<Celebration kind={kind} />);

    fireEvent.animationStart(await impactOf(container));

    expect(playSound.mock.calls).toEqual([[kind]]);
  });

  it("keeps a celebration the person already saw silent", async () => {
    const { container } = render(<Celebration kind="brinde" still />);

    fireEvent.animationStart(await impactOf(container));

    expect(playSound).not.toHaveBeenCalled();
  });
});
