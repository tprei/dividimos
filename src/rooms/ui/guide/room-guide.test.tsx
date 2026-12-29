import { render, screen } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomGuide, type RoomGuideProps } from "@/rooms/ui/guide/room-guide";
import { REDUCED_MOTION_QUERY } from "@/shared/device/use-media-query";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));

const HOST_TITLES = [
  "Toque no que você consumiu",
  "Chame a galera",
  "Pra dividir, escolha mais de uma pessoa",
  "Não foi igual?",
];
const PARTICIPANT_TITLES = ["Toque no que você consumiu", "Dividiu com alguém?", "Marcou tudo? É só avisar"];
const SLIDES = [
  ...HOST_TITLES.map((title, index) => ({ role: "host" as const, title, index })),
  ...PARTICIPANT_TITLES.map((title, index) => ({ role: "participant" as const, title, index })),
];
const CONTROLS = "button, a[href], input, select, textarea, [tabindex]";

function currentSlide(): HTMLElement {
  const slide = document.querySelector<HTMLElement>('[aria-roledescription="slide"]:not([inert])');
  if (!slide) throw new Error("no slide on screen");
  return slide;
}

function titleOnScreen(): string | null | undefined {
  return currentSlide().querySelector("h3")?.textContent;
}

function open(role: RoomGuideProps["role"]) {
  const onClose = vi.fn();
  render(<RoomGuide role={role} open onClose={onClose} />);
  return { onClose, user: userEvent.setup() };
}

async function advance(user: UserEvent, times: number) {
  for (let step = 0; step < times; step += 1) await user.click(screen.getByRole("button", { name: "Próximo" }));
}

describe("RoomGuide", () => {
  beforeEach(() => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: query === REDUCED_MOTION_QUERY,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
    vi.spyOn(HTMLElement.prototype, "scrollTo").mockImplementation(function (
      this: HTMLElement,
      options?: ScrollToOptions | number,
    ) {
      if (!(options instanceof Object)) return;
      this.scrollLeft = options.left ?? 0;
      this.dispatchEvent(new Event("scroll"));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(SLIDES)("closes from Pular on the $role slide $title", async ({ role, title, index }) => {
    const { onClose, user } = open(role);
    await advance(user, index);
    expect(titleOnScreen()).toBe(title);

    await user.click(screen.getByRole("button", { name: "Pular" }));

    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([
    { role: "host" as const, titles: HOST_TITLES },
    { role: "participant" as const, titles: PARTICIPANT_TITLES },
  ])("takes the $role through every slide with Próximo to Começar", async ({ role, titles }) => {
    const { onClose, user } = open(role);
    const seen = [titleOnScreen()];
    while (screen.queryByRole("button", { name: "Próximo" })) {
      await advance(user, 1);
      seen.push(titleOnScreen());
    }

    expect(seen).toEqual(titles);
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Começar" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("never shows a participant how to divide between several people or in uneven parts", () => {
    open("participant");

    const titles = [...document.querySelectorAll('[aria-roledescription="slide"] h3')].map((h3) => h3.textContent);

    expect(titles).toEqual(PARTICIPANT_TITLES);
    expect(screen.queryByText("Pra dividir, escolha mais de uma pessoa")).not.toBeInTheDocument();
    expect(screen.queryByText("Não foi igual?")).not.toBeInTheDocument();
  });

  it.each(SLIDES)("keeps the demo inert on the $role slide $title", async ({ role, index }) => {
    const { user } = open(role);
    await advance(user, index);

    const controls = [...currentSlide().querySelectorAll(CONTROLS)];

    expect(controls.length).toBeGreaterThan(0);
    expect(controls.filter((control) => !control.closest("[inert]"))).toEqual([]);
  });
});
