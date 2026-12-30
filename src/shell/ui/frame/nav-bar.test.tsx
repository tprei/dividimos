import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NavBar } from "@/shell/ui/frame/nav-bar";

const path = vi.hoisted(() => ({ current: "/app/groups" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.current }));

const onReselect = vi.fn();

function tap(name: string): boolean {
  render(
    <NavBar
      counted={false}
      pendingHref={null}
      onReselect={onReselect}
      holdHint={{ showing: false, onHeld: vi.fn() }}
    />,
  );
  const link = screen.getByRole("link", { name });
  link.addEventListener("click", (event) => event.preventDefault());
  return fireEvent.click(link);
}

beforeEach(() => {
  onReselect.mockClear();
  path.current = "/app/groups";
});

describe("NavBar", () => {
  it("goes to the top when the open tab is tapped again", () => {
    tap("Grupos");
    expect(onReselect).toHaveBeenCalledOnce();
  });

  it("leaves a deeper screen to the link, which opens the tab's first page", () => {
    path.current = "/app/groups/g1";
    tap("Grupos");
    expect(onReselect).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Grupos" })).toHaveAttribute("href", "/app/groups");
  });
});
