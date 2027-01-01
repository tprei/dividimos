import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { guestLook } from "@/people/domain/guest-look";
import { GuestAvatar } from "./guest-avatar";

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

  it("speaks the name when it stands alone, and is decorative next to one", () => {
    const { container, rerender } = render(<GuestAvatar id="guest-ana" name="Ana de" standalone />);
    expect(screen.getByRole("img", { name: "Ana de" })).toBeInTheDocument();

    rerender(<GuestAvatar id="guest-ana" name="Ana de" />);
    expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("img")).toBeNull();
  });
});
