import { cleanup, fireEvent, render } from "@testing-library/react";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { formatBRL } from "@/shared/kernel/cents";
import { parseAllocationPercentText } from "@/shared/kernel/decimal-text";
import { percentText } from "@/expenses/domain/item-division";
import { propertyConfig } from "@/test/property";
import { SplitEditor, type SplitPerson } from "./split-editor";
import { useSplitDraft } from "./use-split-draft";
import { type DivisionMethod } from "@/ledger/domain/expense-record";

vi.mock("@/shared/device/haptics", () => ({
  haptics: {
    tap: vi.fn(),
    impact: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    selectionChanged: vi.fn(),
  },
}));

const FULL = 10_000;
const PEOPLE: SplitPerson[] = [
  { id: "a", label: "Ana", name: "Ana", avatarUrl: null, isGuest: false },
  { id: "b", label: "Bia", name: "Bia", avatarUrl: null, isGuest: true },
  { id: "c", label: "Caio", name: "Caio", avatarUrl: null, isGuest: false },
];
const IDS = PEOPLE.map((person) => person.id);
const INDEXES = PEOPLE.map((_, index) => index);
const MODES: readonly DivisionMethod[] = ["equal", "percentage", "fixed"];
const TYPED_CHARS = [..."0123456789,.%-+eabc"];
const NOT_A_PERCENT = ["abc", "1,2,3", "1.2.3", "-5", "1e2", "--", "%%", "150", "100,01", "12,345"];

interface HarnessProps {
  total: number;
  mode: DivisionMethod;
  included: string[];
}

function Harness({ total, mode, included }: HarnessProps) {
  const split = useSplitDraft({
    peopleIds: IDS,
    totalCents: total,
    includeNewcomers: true,
    seed: () => ({ mode, included }),
  });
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
      <output aria-label="Parcelas">
        {JSON.stringify({
          percent: split.draft.percent.shares,
          fixed: split.draft.fixed.shares,
          cents: split.centsById,
        })}
      </output>
    </>
  );
}

type Balance = Partial<Record<string, number>>;

interface Shares {
  percent: Balance;
  fixed: Balance;
  cents: Balance;
}

interface Model {
  total: number;
  mode: DivisionMethod;
  included: number[];
}

type Op =
  | { kind: "toggle"; pick: number }
  | { kind: "mode"; mode: DivisionMethod }
  | { kind: "typePercent"; pick: number; basisPoints: number }
  | { kind: "clearPercent"; pick: number }
  | { kind: "typeGarbage"; pick: number; text: string }
  | { kind: "slide"; pick: number; percent: number }
  | { kind: "typeFixed"; pick: number; fraction: number }
  | { kind: "complete"; pick: number }
  | { kind: "splitEvenly" };

const totalArb = fc.integer({ min: 1, max: 5_000_000 });
const pickArb = fc.integer({ min: 0, max: 2 });
const setupArb = fc.record({
  total: totalArb,
  mode: fc.constantFrom<DivisionMethod>("equal", "percentage", "fixed"),
  included: fc.subarray(INDEXES),
});
const opArb = fc.oneof(
  fc.record({ kind: fc.constant("toggle" as const), pick: pickArb }),
  fc.record({ kind: fc.constant("mode" as const), mode: fc.constantFrom(...MODES) }),
  fc.record({
    kind: fc.constant("typePercent" as const),
    pick: pickArb,
    basisPoints: fc.integer({ min: 0, max: FULL }),
  }),
  fc.record({ kind: fc.constant("clearPercent" as const), pick: pickArb }),
  fc.record({
    kind: fc.constant("typeGarbage" as const),
    pick: pickArb,
    text: fc.constantFrom(...NOT_A_PERCENT),
  }),
  fc.record({
    kind: fc.constant("slide" as const),
    pick: pickArb,
    percent: fc.integer({ min: 0, max: 100 }),
  }),
  fc.record({
    kind: fc.constant("typeFixed" as const),
    pick: pickArb,
    fraction: fc.integer({ min: 0, max: 1200 }),
  }),
  fc.record({ kind: fc.constant("complete" as const), pick: pickArb }),
  fc.record({ kind: fc.constant("splitEvenly" as const) }),
);
const invalidPercentText = fc
  .array(fc.constantFrom(...TYPED_CHARS), { maxLength: 8 })
  .map((chars) => chars.join(""))
  .filter((text) => text !== "" && !parseAllocationPercentText(text).ok);

async function freshScreen(): Promise<void> {
  cleanup();
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  await promise;
}

function mustQuery<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (found === null) throw new Error(`missing ${selector}`);
  return found;
}

function restingCents(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
}

function plainCents(cents: number): string {
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`;
}

function share(balance: Balance, index: number): number {
  return balance[IDS[index]] ?? 0;
}

function spreadOf(balance: Balance, indexes: number[]): number {
  const values = indexes.map((index) => share(balance, index));
  return Math.max(...values) - Math.min(...values);
}

function readShares(container: HTMLElement): Shares {
  return JSON.parse(mustQuery(container, 'output[aria-label="Parcelas"]').textContent ?? "");
}

function rowAt(container: HTMLElement, index: number): HTMLElement {
  return mustQuery(container, `ul[aria-label="Quem consumiu"] > li:nth-child(${index + 1})`);
}

function percentBox(container: HTMLElement, index: number): HTMLInputElement {
  return mustQuery<HTMLInputElement>(
    container,
    `input[aria-label="Percentual que ${PEOPLE[index].name} consumiu"]`,
  );
}

function fixedBox(container: HTMLElement, index: number): HTMLInputElement {
  return mustQuery<HTMLInputElement>(container, `input[aria-label="Valor que ${PEOPLE[index].name} consumiu"]`);
}

function slider(container: HTMLElement, index: number): HTMLInputElement {
  return mustQuery<HTMLInputElement>(
    container,
    `input[aria-label="Ajustar o percentual que ${PEOPLE[index].name} consumiu"]`,
  );
}

function completeButton(container: HTMLElement, index: number): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>(`button[aria-label^="Completar: ${PEOPLE[index].name} "]`);
}

function typeInto(input: HTMLInputElement, text: string): void {
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
}

function promisedAmount(label: string, balance: "percentage" | "fixed"): number {
  const text = label.slice(label.lastIndexOf("(+") + 2, -1);
  if (balance === "percentage") {
    return Math.round(Number(text.slice(0, -1).replace(",", ".")) * 100);
  }
  return Math.round(Number(text.replace(/\./g, "").replace(",", ".")) * 100);
}

function expectSplitState(container: HTMLElement, model: Model): void {
  const { total, mode, included } = model;
  const shares = readShares(container);
  const count = included.length;
  const sumOf = (balance: Balance) => included.reduce((acc, index) => acc + share(balance, index), 0);

  INDEXES.forEach((index) => {
    const pressed = mustQuery(rowAt(container, index), "button[aria-pressed]").getAttribute("aria-pressed");
    expect(pressed).toBe(included.includes(index) ? "true" : "false");
  });
  for (const option of MODES) {
    const radio = mustQuery<HTMLInputElement>(container, `input[type="radio"][value="${option}"]`);
    expect(radio.checked).toBe(option === mode);
  }
  if (count === 0) {
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Escolha quem consumiu.");
  } else {
    expect(container.textContent).not.toMatch(/Faltam|Sobram/);
  }

  expect(sumOf(shares.percent)).toBe(count === 0 ? 0 : FULL);
  expect(sumOf(shares.fixed)).toBe(count === 0 ? 0 : total);
  expect(sumOf(shares.cents)).toBe(count === 0 ? 0 : total);
  INDEXES.filter((index) => !included.includes(index)).forEach((index) => {
    expect([share(shares.percent, index), share(shares.fixed, index), share(shares.cents, index)]).toEqual([
      0, 0, 0,
    ]);
  });
  if (mode === "equal") {
    expect(spreadOf(shares.cents, included)).toBeLessThanOrEqual(1);
  }

  expect(container.querySelectorAll('input[aria-label^="Percentual que "]').length).toBe(
    mode === "percentage" ? count : 0,
  );
  expect(container.querySelectorAll('input[type="range"]').length).toBe(mode === "percentage" ? count : 0);
  expect(container.querySelectorAll('input[aria-label^="Valor que "]').length).toBe(mode === "fixed" ? count : 0);

  for (const index of included) {
    const cents = share(shares.cents, index);
    const basisPoints = share(shares.percent, index);
    if (mode === "percentage") {
      expect(Math.abs(cents * FULL - total * basisPoints)).toBeLessThan(FULL);
      const parsed = parseAllocationPercentText(percentBox(container, index).value);
      expect(parsed.ok && parsed.value).toBe(basisPoints);
      expect(Number(slider(container, index).getAttribute("aria-valuenow"))).toBe(basisPoints / 100);
    }
    if (mode === "fixed") {
      expect(cents).toBe(share(shares.fixed, index));
      expect(fixedBox(container, index).value).toBe(cents === 0 ? "" : restingCents(cents));
    } else {
      expect(rowAt(container, index).textContent).toContain(formatBRL(cents));
    }
  }
}

function applyOp(container: HTMLElement, model: Model, op: Op): Model {
  const count = model.included.length;
  switch (op.kind) {
    case "toggle": {
      fireEvent.click(mustQuery(rowAt(container, op.pick), "button[aria-pressed]"));
      const included = INDEXES.filter((index) =>
        index === op.pick ? !model.included.includes(index) : model.included.includes(index),
      );
      return { ...model, included };
    }
    case "mode": {
      fireEvent.click(mustQuery<HTMLInputElement>(container, `input[type="radio"][value="${op.mode}"]`));
      return { ...model, mode: op.mode };
    }
    case "typePercent": {
      if (model.mode !== "percentage" || count === 0) return model;
      const index = model.included[op.pick % count];
      typeInto(percentBox(container, index), percentText(op.basisPoints));
      expect(share(readShares(container).percent, index)).toBe(count === 1 ? FULL : op.basisPoints);
      return model;
    }
    case "clearPercent": {
      if (model.mode !== "percentage" || count === 0) return model;
      const index = model.included[op.pick % count];
      typeInto(percentBox(container, index), "");
      expect(share(readShares(container).percent, index)).toBe(count === 1 ? FULL : 0);
      return model;
    }
    case "typeGarbage": {
      if (model.mode !== "percentage" || count === 0) return model;
      const index = model.included[op.pick % count];
      const before = readShares(container);
      typeInto(percentBox(container, index), op.text);
      expect(readShares(container)).toEqual(before);
      return model;
    }
    case "slide": {
      if (model.mode !== "percentage" || count === 0) return model;
      const index = model.included[op.pick % count];
      const range = slider(container, index);
      if (range.value === String(op.percent)) return model;
      fireEvent.change(range, { target: { value: String(op.percent) } });
      expect(share(readShares(container).percent, index)).toBe(count === 1 ? FULL : op.percent * 100);
      return model;
    }
    case "typeFixed": {
      if (model.mode !== "fixed" || count === 0) return model;
      const index = model.included[op.pick % count];
      const cents = Math.round((model.total * op.fraction) / 1000);
      typeInto(fixedBox(container, index), plainCents(cents));
      expect(share(readShares(container).fixed, index)).toBe(
        count === 1 ? model.total : Math.min(cents, model.total),
      );
      return model;
    }
    case "complete": {
      if (model.mode === "equal" || count === 0) return model;
      const index = model.included[op.pick % count];
      const button = completeButton(container, index);
      if (button === null) return model;
      const balance = model.mode === "percentage" ? "percent" : model.mode;
      const label = button.getAttribute("aria-label") ?? "";
      const before = readShares(container);
      fireEvent.click(button);
      const after = readShares(container);
      expect(share(after[balance], index) - share(before[balance], index)).toBe(promisedAmount(label, model.mode));
      expect(completeButton(container, index)).toBeNull();
      return model;
    }
    case "splitEvenly": {
      const button = Array.from(container.querySelectorAll("button")).find(
        (candidate) => candidate.textContent?.trim() === "Dividir igual",
      );
      if (button === undefined) return model;
      fireEvent.click(button);
      const after = readShares(container);
      expect(spreadOf(after.percent, model.included)).toBeLessThanOrEqual(1);
      expect(spreadOf(after.fixed, model.included)).toBeLessThanOrEqual(1);
      return model;
    }
  }
}

describe("SplitEditor properties", () => {
  it("keeps shares, displayed money and controls in step across random interactions", async () => {
    await fc.assert(
      fc.asyncProperty(setupArb, fc.array(opArb, { minLength: 1, maxLength: 10 }), async (setup, ops) => {
        await freshScreen();
        const { container } = render(
          <Harness total={setup.total} mode={setup.mode} included={setup.included.map((index) => IDS[index])} />,
        );
        let model: Model = setup;
        expectSplitState(container, model);
        for (const op of ops) {
          model = applyOp(container, model, op);
          expectSplitState(container, model);
        }
      }),
      propertyConfig(300),
    );
  });

  it("never commits a typed percentage the parser rejects", async () => {
    await fc.assert(
      fc.asyncProperty(
        totalArb,
        fc.subarray(INDEXES, { minLength: 1 }),
        pickArb,
        invalidPercentText,
        async (total, included, pick, text) => {
          await freshScreen();
          const model: Model = { total, mode: "percentage", included };
          const { container } = render(
            <Harness total={total} mode="percentage" included={included.map((index) => IDS[index])} />,
          );
          const index = included[pick % included.length];
          const before = readShares(container);
          typeInto(percentBox(container, index), text);
          expect(readShares(container)).toEqual(before);
          expectSplitState(container, model);
        },
      ),
      propertyConfig(300),
    );
  });
});
