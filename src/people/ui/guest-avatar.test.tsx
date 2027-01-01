import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { guestLook } from "@/people/domain/guest-look";
import { GuestAvatar } from "./guest-avatar";
import { UserAvatar } from "./user-avatar";

const drawings = (container: HTMLElement) =>
  [...container.querySelectorAll("img")].map((image) => image.getAttribute("src"));

describe("GuestAvatar", () => {
  it("shows the animal of the guest's id, whatever they are called", () => {
    const { container } = render(
      <>
        <GuestAvatar id="guest-ana" name="Ana" />
        <GuestAvatar id="guest-ana" name="Ana Maria" size="lg" />
      </>,
    );
    const drawing = `/guest-animals/${guestLook("guest-ana").animal}.svg`;
    expect(drawings(container)).toEqual([drawing, drawing]);
  });

  const lines = (container: HTMLElement, color: "stroke-primary" | "stroke-muted-foreground") =>
    container.querySelector(`path.${color}`)?.getAttribute("d")?.match(/M/g)?.length ?? 0;

  it.each([
    ["xs", 7],
    ["sm", 7],
    ["md", 10],
    ["lg", 10],
  ] as const)("has a broken circle at size %s, and a member never does", (size, count) => {
    const guest = render(<GuestAvatar id="guest-ana" name="Ana" size={size} />);
    expect(lines(guest.container, "stroke-muted-foreground")).toBe(count);
    expect(lines(guest.container, "stroke-primary")).toBe(0);

    const member = render(<UserAvatar id="ana" name="Ana" size={size} />);
    expect(member.container.querySelector("svg")).toBeNull();
  });

  it("turns its own circle amber when picked, all of it or only that person's part", () => {
    const { container, rerender } = render(<GuestAvatar id="guest-ana" name="Ana" lit />);
    expect(lines(container, "stroke-primary")).toBe(10);
    expect(lines(container, "stroke-muted-foreground")).toBe(0);

    rerender(<GuestAvatar id="guest-ana" name="Ana" lit={{ startDegrees: 0, sweepDegrees: 120 }} />);
    expect(lines(container, "stroke-primary")).toBe(3);
    expect(lines(container, "stroke-muted-foreground")).toBe(7);
  });

  it("speaks the name when it stands alone, and is decorative next to one", () => {
    const { container, rerender } = render(<GuestAvatar id="guest-ana" name="Ana de" standalone />);
    expect(screen.getByRole("img", { name: "Ana de" })).toBeInTheDocument();

    rerender(<GuestAvatar id="guest-ana" name="Ana de" />);
    expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("img")).toBeNull();
  });
});
