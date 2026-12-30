import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { haptics } from "@/shared/device/haptics";
import { SplitEditor, type SplitPerson } from "./split-editor";
import { useSplitDraft, type SplitDraft } from "./use-split-draft";

vi.mock("@/shared/device/haptics", () => ({
  haptics: {
    tap: vi.fn(),
    impact: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    selectionChanged: vi.fn(),
  },
}));

const PEOPLE: SplitPerson[] = [
  { id: "a", label: "Ana", name: "Ana", avatarUrl: null, isGuest: false },
  { id: "b", label: "Bia", name: "Bia", avatarUrl: null, isGuest: true },
  { id: "c", label: "Caio", name: "Caio", avatarUrl: null, isGuest: false },
];
const IDS = PEOPLE.map((person) => person.id);

interface Shares {
  percent: Record<string, number>;
  fixed: Record<string, number>;
  cents: Record<string, number>;
}

function renderEditor(totalCents: number, mode: SplitDraft["mode"]) {
  function Harness() {
    const split = useSplitDraft({
      peopleIds: IDS,
      totalCents,
      includeNewcomers: true,
      seed: () => ({ mode, included: IDS }),
    });
    const shares: Shares = {
      percent: split.draft.percent.shares,
      fixed: split.draft.fixed.shares,
      cents: split.centsById,
    };
    return (
      <>
        <SplitEditor
          label="Quem consumiu"
          people={PEOPLE}
          mode={split.draft.mode}
          onModeChange={split.setMode}
          included={split.draft.included}
          onToggle={split.toggle}
          basisPointsById={split.draft.percent.shares}
          centsById={split.centsById}
          onShareChange={split.setShare}
          completable={split.completable}
          onComplete={split.complete}
          onSplitEvenly={split.canSplitEvenly ? split.splitEvenly : null}
          emptyText="Escolha quem consumiu."
          shareVerb="consumiu"
          remainderCents={split.remainderCents}
        />
        <output aria-label="Parcelas">{JSON.stringify(shares)}</output>
      </>
    );
  }
  render(<Harness />);
  const shares = (): Shares => JSON.parse(screen.getByLabelText("Parcelas").textContent ?? "{}");
  const sumOf = (values: Record<string, number>) => IDS.reduce((sum, id) => sum + (values[id] ?? 0), 0);
  return {
    shares,
    percentSum: () => sumOf(shares().percent),
    centsSum: () => sumOf(shares().cents),
  };
}

function slider(name: string) {
  return screen.getByRole("slider", { name: `Ajustar o percentual que ${name} consumiu` });
}

function percentBox(name: string) {
  return screen.getByRole("textbox", { name: `Percentual que ${name} consumiu` });
}

function drag(target: HTMLElement, ...percents: number[]) {
  fireEvent.pointerDown(target, { clientX: 0 });
  fireEvent.pointerMove(target, { clientX: 40 });
  for (const percent of percents) fireEvent.change(target, { target: { value: String(percent) } });
  fireEvent.pointerUp(target);
}

function tap(target: HTMLElement, percent: number) {
  fireEvent.pointerDown(target, { clientX: 0 });
  fireEvent.change(target, { target: { value: String(percent) } });
  fireEvent.pointerUp(target);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("SplitEditor percent sliders", () => {
  it("keeps the shares on exactly 100% and the centavos on the total while dragging", () => {
    const { shares, percentSum, centsSum } = renderEditor(6001, "percentage");

    drag(slider("Ana"), 37);

    expect(shares().percent).toEqual({ a: 3700, b: 3150, c: 3150 });
    expect(percentSum()).toBe(10_000);
    expect(centsSum()).toBe(6001);
    expect(percentBox("Bia")).toHaveValue("31,50");

    drag(slider("Caio"), 12);
    expect(percentSum()).toBe(10_000);
    expect(centsSum()).toBe(6001);
  });

  it("sticks to a quarter when dragged next to it, but arrow keys still reach every percent", () => {
    const { shares } = renderEditor(10_000, "percentage");

    drag(slider("Ana"), 49);
    expect(shares().percent.a).toBe(5000);
    expect(haptics.selectionChanged).toHaveBeenCalledOnce();

    fireEvent.change(slider("Ana"), { target: { value: "49" } });
    expect(shares().percent.a).toBe(4900);
  });

  it("hands back what a drag borrowed when it comes back down", () => {
    const { shares, percentSum } = renderEditor(10_000, "percentage");
    fireEvent.change(percentBox("Ana"), { target: { value: "60" } });

    drag(slider("Bia"), 50, 30);

    expect(shares().percent).toEqual({ a: 6000, b: 3000, c: 1000 });
    expect(percentSum()).toBe(10_000);
  });

  it("doesn't pull a tap to the quarter, and a key press ends a drag that lost its pointer", () => {
    const { shares } = renderEditor(10_000, "percentage");

    tap(slider("Ana"), 49);
    expect(shares().percent.a).toBe(4900);

    fireEvent.pointerDown(slider("Caio"), { clientX: 0 });
    fireEvent.pointerMove(slider("Caio"), { clientX: 40 });
    fireEvent.keyDown(slider("Caio"), { key: "ArrowRight" });
    fireEvent.change(slider("Caio"), { target: { value: "24" } });
    expect(shares().percent.c).toBe(2400);
  });
});

describe("SplitEditor typed parts", () => {
  const amountBox = (name: string) => screen.getByRole("textbox", { name: `Valor que ${name} consumiu` });
  const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });

  it("hands back what a mistyped amount took from the others once it is corrected", () => {
    const { shares, centsSum } = renderEditor(10_000, "fixed");
    type(amountBox("Ana"), "20,00");
    type(amountBox("Bia"), "30,00");

    type(amountBox("Caio"), "5000");
    expect(shares().fixed).toEqual({ a: 0, b: 0, c: 10_000 });
    type(amountBox("Caio"), "50,00");

    expect(shares().fixed).toEqual({ a: 2_000, b: 3_000, c: 5_000 });
    expect(centsSum()).toBe(10_000);
  });

  it("hands back what a mistyped percentage took from the others once it is corrected", () => {
    const { shares, percentSum } = renderEditor(10_000, "percentage");
    type(percentBox("Ana"), "20");
    type(percentBox("Bia"), "30");

    type(percentBox("Caio"), "95");
    type(percentBox("Caio"), "50");

    expect(shares().percent).toEqual({ a: 2_000, b: 3_000, c: 5_000 });
    expect(percentSum()).toBe(10_000);
  });

  it("starts from the parts on screen once somebody else's part was typed", () => {
    const { shares } = renderEditor(10_000, "fixed");
    type(amountBox("Ana"), "20,00");
    type(amountBox("Bia"), "30,00");
    type(amountBox("Caio"), "90,00");
    type(amountBox("Ana"), "5,00");

    type(amountBox("Caio"), "50,00");

    expect(shares().fixed).toEqual({ a: 500, b: 4_500, c: 5_000 });
  });
});

describe("SplitEditor completar", () => {
  it("hands one person exactly what the untouched people held", () => {
    const { shares, percentSum } = renderEditor(6000, "percentage");
    expect(screen.queryByRole("button", { name: /^Completar/ })).not.toBeInTheDocument();

    fireEvent.change(percentBox("Ana"), { target: { value: "70" } });
    fireEvent.click(screen.getByRole("button", { name: "Completar: Caio fica com o que falta (+15%)" }));

    expect(shares().percent).toEqual({ a: 7000, b: 0, c: 3000 });
    expect(shares().cents).toEqual({ a: 4200, b: 0, c: 1800 });
    expect(percentSum()).toBe(10_000);
    expect(screen.queryByRole("button", { name: /^Completar/ })).not.toBeInTheDocument();
  });

  it("gives back the typed percentages after a look at the amounts", () => {
    const { shares } = renderEditor(7_753, "percentage");
    fireEvent.change(percentBox("Ana"), { target: { value: "46,01" } });

    fireEvent.click(screen.getByRole("radio", { name: "Valores" }));
    expect(shares().fixed).toEqual({ a: 3_567, b: 2_093, c: 2_093 });
    fireEvent.click(screen.getByRole("radio", { name: "%" }));

    expect(shares().percent).toEqual({ a: 4_601, b: 2_700, c: 2_699 });
    expect(shares().cents).toEqual({ a: 3_567, b: 2_093, c: 2_093 });
  });

  it("turns typed amounts into the round percentages that give them", () => {
    const { shares } = renderEditor(3_333, "fixed");
    fireEvent.change(screen.getByRole("textbox", { name: "Valor que Ana consumiu" }), { target: { value: "13,33" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Valor que Bia consumiu" }), { target: { value: "11,67" } });

    fireEvent.click(screen.getByRole("radio", { name: "%" }));

    expect(shares().percent).toEqual({ a: 4_000, b: 3_500, c: 2_500 });
    expect(shares().cents).toEqual({ a: 1_333, b: 1_167, c: 833 });
  });

  it("completes typed amounts to the exact centavo", () => {
    const { shares, centsSum } = renderEditor(10_001, "fixed");

    fireEvent.change(screen.getByRole("textbox", { name: "Valor que Ana consumiu" }), { target: { value: "20,00" } });
    fireEvent.click(screen.getByRole("button", { name: "Completar: Bia fica com o que falta (+40,00)" }));

    expect(shares().fixed).toEqual({ a: 2000, b: 8001, c: 0 });
    expect(centsSum()).toBe(10_001);
  });

  it("offers no Completar that would not move a centavo", () => {
    renderEditor(100, "percentage");

    fireEvent.change(percentBox("Ana"), { target: { value: "50" } });
    fireEvent.change(percentBox("Bia"), { target: { value: "49,99" } });

    expect(screen.queryByRole("button", { name: /^Completar/ })).not.toBeInTheDocument();
  });
});
