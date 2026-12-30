import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NavBar } from "@/shell/ui/frame/nav-bar";

const place = vi.hoisted(() => ({ pathname: "/app" }));
vi.mock("next/navigation", () => ({ usePathname: () => place.pathname }));

const HINT = "Segure para mais opções";
const onHeld = vi.fn();
const visited: string[] = [];
const FINGER = { pointerId: 1, isPrimary: true, pointerType: "touch", button: 0 };
const ON_BUTTON = { ...FINGER, clientX: 195, clientY: 800 };
const ON_MENU = { ...FINGER, clientX: 195, clientY: 700 };
const FAR_AWAY = { ...FINGER, clientX: 20, clientY: 100 };

function recordVisit(event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (link === null || event.defaultPrevented) return;
  visited.push(link.getAttribute("href") ?? "");
  event.preventDefault();
}

const nav = (showing = false) => (
  <NavBar counted={false} pendingHref={null} onReselect={vi.fn()} holdHint={{ showing, onHeld }} />
);

function renderNav(showing = false) {
  render(nav(showing));
  const button = screen.getByRole("link", { name: "Nova conta" });
  button.getBoundingClientRect = () => new DOMRect(167, 772, 56, 56);
  return button;
}

function fingerLandsOn(element: Element | null) {
  document.elementFromPoint = () => element;
}

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function hold(button: HTMLElement) {
  fireEvent.pointerDown(button, ON_BUTTON);
  wait(400);
}

beforeEach(() => {
  vi.useFakeTimers();
  onHeld.mockClear();
  visited.length = 0;
  place.pathname = "/app";
  fingerLandsOn(null);
  document.addEventListener("click", recordVisit, true);
});

afterEach(() => {
  act(() => {
    vi.runOnlyPendingTimers();
  });
  document.removeEventListener("click", recordVisit, true);
  vi.useRealTimers();
});

describe("the plus button of the nav bar", () => {
  it("still goes to Nova conta on a tap", () => {
    const button = renderNav();
    fireEvent.pointerDown(button, ON_BUTTON);
    wait(120);
    fireEvent.pointerUp(button, ON_BUTTON);
    fireEvent.click(button);
    wait(1_000);

    expect(visited).toEqual(["/app/bill/new"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens the menu when held and goes nowhere when the finger lifts", () => {
    const button = renderNav();
    hold(button);
    expect(screen.getByRole("dialog", { name: "Nova conta" })).toBeInTheDocument();

    fireEvent.pointerUp(button, ON_BUTTON);
    expect(fireEvent.touchEnd(button)).toBe(false);
    fireEvent.click(button);

    expect(visited).toEqual([]);
    expect(screen.getByRole("link", { name: "Escanear nota" })).toHaveAttribute("href", "/app/bill/new?scan=true");
    expect(screen.getByRole("link", { name: "Criar sala" })).toHaveAttribute("href", "/app/bill/new?room=true");
    expect(screen.getByRole("link", { name: "Entrar em sala" })).toHaveAttribute("href", "/sala");
  });

  it.each([
    ["the finger moves away", () => fireEvent.pointerMove(window, { ...ON_BUTTON, clientY: 788 })],
    ["the browser takes the touch", () => fireEvent.pointerCancel(window, ON_BUTTON)],
    [
      "a second finger lands",
      () => fireEvent.pointerDown(document.body, { ...FAR_AWAY, pointerId: 2, isPrimary: false }),
    ],
  ])("does not open when %s before the time", (_reason, interrupt) => {
    const button = renderNav();
    fireEvent.pointerDown(button, ON_BUTTON);
    wait(200);
    interrupt();
    wait(1_000);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("chooses the item the finger slides to and lifts on", () => {
    const button = renderNav();
    hold(button);
    const scan = screen.getByRole("link", { name: "Escanear nota" });

    fingerLandsOn(scan);
    fireEvent.pointerMove(window, ON_MENU);
    expect(visited).toEqual([]);
    fireEvent.pointerUp(window, ON_MENU);
    fireEvent.click(button);

    expect(visited).toEqual(["/app/bill/new?scan=true"]);
  });

  it("closes without choosing when the finger leaves the items and lifts outside", () => {
    const button = renderNav();
    hold(button);
    fingerLandsOn(screen.getByRole("link", { name: "Criar sala" }));
    fireEvent.pointerMove(window, ON_MENU);
    fingerLandsOn(null);
    fireEvent.pointerMove(window, FAR_AWAY);
    fireEvent.pointerUp(window, FAR_AWAY);
    wait(1_000);

    expect(visited).toEqual([]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens while a list on the screen is still gliding", () => {
    const button = renderNav();
    fireEvent.pointerDown(button, ON_BUTTON);
    wait(200);
    fireEvent.scroll(document.body);
    wait(200);

    expect(screen.getByRole("dialog", { name: "Nova conta" })).toBeInTheDocument();
  });

  it("closes when the screen under it changes, and stays closed on the way back", () => {
    const view = render(nav());
    fireEvent.contextMenu(screen.getByRole("link", { name: "Nova conta" }));
    expect(screen.getByRole("dialog", { name: "Nova conta" })).toBeInTheDocument();

    place.pathname = "/app/groups";
    view.rerender(nav());
    wait(1_000);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    place.pathname = "/app";
    view.rerender(nav());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens from the keyboard", () => {
    const button = renderNav();
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.keyDown(button, { key: "F10", shiftKey: true });

    expect(screen.getByRole("dialog", { name: "Nova conta" })).toBeInTheDocument();
  });

  it("opens on a right click and leaves the phone's own link menu closed", () => {
    const button = renderNav();
    const longPress = new PointerEvent("contextmenu", { bubbles: true, cancelable: true, pointerType: "touch" });
    expect(fireEvent(button, longPress)).toBe(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    expect(fireEvent.contextMenu(button)).toBe(false);
    expect(screen.getByRole("dialog", { name: "Nova conta" })).toBeInTheDocument();
  });

  it("says it can be held only while the hint is showing", () => {
    const view = render(nav(false));
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();

    view.rerender(nav(true));
    expect(screen.getAllByText(HINT)).toHaveLength(1);

    view.rerender(nav(false));
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });

  it("tells screen readers it can be held, with or without the hint", () => {
    expect(renderNav()).toHaveAttribute("aria-description", HINT);
    expect(screen.getByRole("link", { name: "Grupos" })).not.toHaveAttribute("aria-description");
  });

  it.each([
    ["a hold", hold],
    ["a right click", (button: HTMLElement) => fireEvent.contextMenu(button)],
    ["the keyboard", (button: HTMLElement) => fireEvent.keyDown(button, { key: "F10", shiftKey: true })],
  ])("reports the menu opened by %s and takes the hint away at once", (_way, openMenu) => {
    const button = renderNav(true);
    expect(onHeld).not.toHaveBeenCalled();
    openMenu(button);

    expect(screen.getByRole("dialog", { name: "Nova conta" })).toBeInTheDocument();
    expect(onHeld).toHaveBeenCalledOnce();
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });

  it("still goes to Nova conta on a tap while the hint is showing", () => {
    const button = renderNav(true);
    fireEvent.pointerDown(button, ON_BUTTON);
    wait(120);
    expect(screen.getByText(HINT)).toBeInTheDocument();
    fireEvent.pointerUp(button, ON_BUTTON);
    fireEvent.click(button);
    wait(1_000);

    expect(visited).toEqual(["/app/bill/new"]);
    expect(onHeld).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
