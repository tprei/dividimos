import { act, cleanup, fireEvent, render } from "@testing-library/react";
import fc from "fast-check";
import { describe, expect, it, type Mock, vi } from "vitest";
import type { BillPerson } from "@/expenses/domain/bill-people";
import { ItemDivisionEditor } from "@/expenses/ui/division/item-division-editor";
import { formatBRL } from "@/shared/kernel/cents";
import { parseAllocationPercentText, parseExpenseCentsText } from "@/shared/kernel/decimal-text";
import { allocateByBasisPoints, allocateEvenly } from "@/shared/kernel/allocation";
import {
  centsText,
  computeDivision,
  divisionStatusText,
  FULL_PERCENT_BASIS_POINTS,
  type ItemDivisionValue,
  percentText,
} from "@/expenses/domain/item-division";
import { type DivisionMethod } from "@/ledger/domain/expense-record";
import { propertyConfig } from "@/test/property";

vi.mock("@/shared/device/haptics", () => ({
  haptics: {
    tap: vi.fn(),
    impact: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    selectionChanged: vi.fn(),
  },
}));

const ITEM_ID = "i1";
const ITEM_NAME = "Picanha";
const AUTOSAVE_DELAY_MS = 400;
const PEOPLE: BillPerson[] = [
  { id: "u1", name: "Ana", handle: "ana", avatarUrl: null, isGuest: false },
  { id: "u2", name: "Bruno", handle: "bruno", avatarUrl: null, isGuest: false },
  { id: "g1", name: "Maria", handle: null, avatarUrl: null, isGuest: true },
];
const ALL = PEOPLE.map((_, index) => index);
const MODES: DivisionMethod[] = ["equal", "percentage", "fixed"];
const MODE_LABEL: Record<DivisionMethod, string> = { equal: "Igual", percentage: "Percentual", fixed: "Fixo" };
const PLAIN_FIXED = { format: "plain_decimal", zeroPolicy: "allow" } as const;
const PERCENT_CHIPS = [500, 1000, 2500];

type Save = (value: ItemDivisionValue) => void;

interface Harness {
  container: HTMLElement;
  itemCents: number;
  onSave: Mock<Save>;
  onClose: Mock<() => void>;
}

interface Model {
  mode: DivisionMethod;
  selected: boolean[];
  percent: (string | undefined)[];
  fixed: (string | undefined)[];
  lastTouched: number | null;
  draftKey: string;
  timerKey: string | null;
  savedKey: string;
  saves: ItemDivisionValue[];
  closes: number;
}

interface View {
  percent: string[];
  fixed: string[];
}

type Op =
  | { kind: "mode"; mode: DivisionMethod }
  | { kind: "toggle"; i: number }
  | { kind: "selectAll" }
  | { kind: "selectNone" }
  | { kind: "type"; i: number; percent: string; fixed: string }
  | { kind: "slide"; i: number; sample: number }
  | { kind: "close"; i: number; delta: number }
  | { kind: "fill" }
  | { kind: "done" }
  | { kind: "wait" };

function must<T extends Element>(element: T | null | undefined): T {
  if (!element) throw new Error("expected element to be rendered");
  return element;
}

function rowLabel(prefix: string, i: number): string {
  const person = PEOPLE[i];
  return `${prefix} ${person.name}${person.handle ? ` (@${person.handle})` : ""} em ${ITEM_NAME}`;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function basisPointsOf(texts: string[]): number[] {
  return texts.map((text) => {
    const parsed = parseAllocationPercentText(text);
    return parsed.ok ? parsed.value : 0;
  });
}

function clickButtonWithText(container: HTMLElement, text: string): void {
  const button = Array.from(container.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  fireEvent.click(must(button));
}

function initialModel(): Model {
  return {
    mode: "equal",
    selected: ALL.map(() => false),
    percent: [],
    fixed: [],
    lastTouched: null,
    draftKey: "",
    timerKey: null,
    savedKey: "",
    saves: [],
    closes: 0,
  };
}

function splitEvenly(ids: number[], total: number, format: (cents: number) => string): string[] {
  const seeded = allocateEvenly(total, ids.length);
  return ALL.map((i) => {
    const k = ids.indexOf(i);
    return seeded.ok && k >= 0 ? format(seeded.value[k]) : format(0);
  });
}

function seedBase(selected: boolean[]): number[] {
  const chosen = ALL.filter((i) => selected[i]);
  return chosen.length > 0 ? chosen : ALL;
}

function viewOf(m: Model, itemCents: number): View {
  const base = seedBase(m.selected);
  const percentSeeds = splitEvenly(base, 100, (pct) => percentText(pct * 100));
  const fixedSeeds = splitEvenly(base, itemCents, centsText);
  return {
    percent: ALL.map((i) => m.percent[i] ?? percentSeeds[i]),
    fixed: ALL.map((i) => m.fixed[i] ?? fixedSeeds[i]),
  };
}

function contributes(mode: DivisionMethod, text: string): boolean {
  const parsed =
    mode === "percentage" ? parseAllocationPercentText(text) : parseExpenseCentsText(text, PLAIN_FIXED);
  return !parsed.ok || parsed.value > 0;
}

function equalDraft(selected: boolean[], itemCents: number): ItemDivisionValue | null {
  const ids = ALL.filter((i) => selected[i]);
  const cents = allocateEvenly(itemCents, ids.length);
  if (!cents.ok) return null;
  return {
    mode: "equal",
    shares: ids.map((i, k) => ({ participantId: PEOPLE[i].id, cents: cents.value[k] })),
  };
}

function draftOf(m: Model, itemCents: number): ItemDivisionValue | null {
  if (m.mode === "equal") return equalDraft(m.selected, itemCents);
  const isPercent = m.mode === "percentage";
  const view = viewOf(m, itemCents);
  const texts = isPercent ? view.percent : view.fixed;
  const included: number[] = [];
  const values: number[] = [];
  for (const i of ALL) {
    const parsed = isPercent
      ? parseAllocationPercentText(texts[i])
      : parseExpenseCentsText(texts[i], PLAIN_FIXED);
    if (!parsed.ok) return null;
    if (parsed.value > 0) {
      included.push(i);
      values.push(parsed.value);
    }
  }
  if (sum(values) !== (isPercent ? FULL_PERCENT_BASIS_POINTS : itemCents)) return null;
  if (!isPercent) {
    return {
      mode: "fixed",
      shares: included.map((i, k) => ({ participantId: PEOPLE[i].id, cents: values[k] })),
    };
  }
  const cents = allocateByBasisPoints(itemCents, values);
  if (!cents.ok) return null;
  return {
    mode: "percentage",
    shares: included.map((i, k) => ({
      participantId: PEOPLE[i].id,
      cents: cents.value[k],
      basisPoints: values[k],
    })),
  };
}

function keyOf(draft: ItemDivisionValue | null): string {
  return draft === null ? "" : JSON.stringify(draft);
}

function trackAutosave(m: Model, itemCents: number): void {
  const key = keyOf(draftOf(m, itemCents));
  if (key === m.draftKey) return;
  m.draftKey = key;
  m.timerKey = key !== "" && key !== m.savedKey ? key : null;
}

function saveDraft(m: Model, draft: ItemDivisionValue): void {
  m.savedKey = keyOf(draft);
  m.saves.push(draft);
}

function setEven(m: Model, ids: number[], itemCents: number): void {
  if (m.mode === "percentage") m.percent = splitEvenly(ids, 100, (pct) => percentText(pct * 100));
  else m.fixed = splitEvenly(ids, itemCents, centsText);
}

function centsOf(draft: ItemDivisionValue | null, i: number): number {
  return draft?.shares.find((share) => share.participantId === PEOPLE[i].id)?.cents ?? 0;
}

function expectedCell(m: Model, draft: ItemDivisionValue | null, view: View, i: number): string | null {
  if (m.mode === "equal" || draft !== null) return formatBRL(centsOf(draft, i));
  const parsed =
    m.mode === "percentage"
      ? parseAllocationPercentText(view.percent[i])
      : parseExpenseCentsText(view.fixed[i], PLAIN_FIXED);
  if (!parsed.ok) return "—";
  return parsed.value === 0 ? formatBRL(0) : null;
}

function includedOf(m: Model, view: View): number[] {
  if (m.mode === "equal") return ALL.filter((i) => m.selected[i]);
  const texts = m.mode === "percentage" ? view.percent : view.fixed;
  return ALL.filter((i) => contributes(m.mode, texts[i]));
}

function byParticipant(texts: string[]): Record<string, string> {
  const byId: Record<string, string> = {};
  for (const i of ALL) byId[PEOPLE[i].id] = texts[i];
  return byId;
}

function expectInStep(h: Harness, m: Model): void {
  const view = viewOf(m, h.itemCents);
  const draft = draftOf(m, h.itemCents);
  for (const mode of MODES) {
    const radio = must(h.container.querySelector(`[role="radio"][aria-label="${MODE_LABEL[mode]}"]`));
    expect(radio.getAttribute("aria-checked")).toBe(String(mode === m.mode));
  }
  if (m.mode === "equal") {
    for (const i of ALL) {
      const toggle = must(
        h.container.querySelector(`[role="switch"][aria-label="${rowLabel("Incluir", i)}"]`),
      );
      expect(toggle.getAttribute("aria-checked")).toBe(String(m.selected[i]));
    }
  } else {
    const prefix = m.mode === "percentage" ? "Percentual de" : "Valor fixo de";
    const texts = m.mode === "percentage" ? view.percent : view.fixed;
    for (const i of ALL) {
      const input = must(h.container.querySelector<HTMLInputElement>(`input[aria-label="${rowLabel(prefix, i)}"]`));
      expect(input.value).toBe(texts[i]);
    }
  }
  for (const i of ALL) {
    const expected = expectedCell(m, draft, view, i);
    const cell = must(h.container.querySelector(`#${ITEM_ID}-share-${PEOPLE[i].id}`));
    if (expected !== null) expect(cell.textContent).toBe(expected);
  }
  const division = computeDivision(
    h.itemCents,
    m.mode,
    includedOf(m, view).map((i) => PEOPLE[i].id),
    byParticipant(view.percent),
    byParticipant(view.fixed),
  );
  expect(division.ok).toBe(draft !== null);
  const remaining = Math.max(0, FULL_PERCENT_BASIS_POINTS - sum(basisPointsOf(view.percent)));
  const fillOffered = m.mode === "percentage" && remaining > 0 && !PERCENT_CHIPS.includes(remaining);
  expect(h.container.querySelector('[data-testid="percent-helpers-fill"]') !== null).toBe(fillOffered);
  expect(must(h.container.querySelector('[aria-live="polite"]')).textContent).toBe(
    divisionStatusText(division, m.mode),
  );
  expect(h.onSave.mock.calls.map(([value]) => value)).toEqual(m.saves);
  expect(h.onClose).toHaveBeenCalledTimes(m.closes);
}

function applyOp(h: Harness, m: Model, op: Op): void {
  const { container, itemCents } = h;
  switch (op.kind) {
    case "mode": {
      fireEvent.click(must(container.querySelector(`[role="radio"][aria-label="${MODE_LABEL[op.mode]}"]`)));
      m.mode = op.mode;
      return;
    }
    case "toggle": {
      if (m.mode !== "equal") return;
      fireEvent.click(must(container.querySelector(`[role="switch"][aria-label="${rowLabel("Incluir", op.i)}"]`)));
      m.selected[op.i] = !m.selected[op.i];
      return;
    }
    case "selectAll": {
      clickButtonWithText(container, "Todos");
      m.selected = ALL.map(() => true);
      if (m.mode !== "equal") setEven(m, ALL, itemCents);
      return;
    }
    case "selectNone": {
      clickButtonWithText(container, "Nenhum");
      m.selected = ALL.map(() => false);
      if (m.mode !== "equal") setEven(m, [], itemCents);
      return;
    }
    case "type": {
      if (m.mode === "equal") return;
      const prefix = m.mode === "percentage" ? "Percentual de" : "Valor fixo de";
      const input = must(container.querySelector<HTMLInputElement>(`input[aria-label="${rowLabel(prefix, op.i)}"]`));
      const text = m.mode === "percentage" ? op.percent : op.fixed;
      fireEvent.focus(input);
      m.lastTouched = op.i;
      fireEvent.change(input, { target: { value: text } });
      if (m.mode === "percentage") m.percent[op.i] = text;
      else m.fixed[op.i] = text;
      return;
    }
    case "close": {
      if (m.mode !== "percentage") return;
      const basisPoints = basisPointsOf(viewOf(m, itemCents).percent);
      const others = sum(basisPoints) - basisPoints[op.i];
      const remaining = FULL_PERCENT_BASIS_POINTS - others + op.delta;
      const closing = Math.min(FULL_PERCENT_BASIS_POINTS, Math.max(0, remaining));
      applyOp(h, m, { kind: "type", i: op.i, percent: percentText(closing), fixed: "" });
      return;
    }
    case "slide": {
      if (m.mode === "equal") return;
      const max = m.mode === "percentage" ? FULL_PERCENT_BASIS_POINTS / 100 : itemCents;
      const next = Math.round((op.sample / 1_000_000) * max);
      const prefix = m.mode === "percentage" ? "Percentual deslizante de" : "Valor deslizante de";
      const slider = must(container.querySelector<HTMLInputElement>(`input[type="range"][aria-label="${rowLabel(prefix, op.i)}"]`));
      if (slider.value === String(next)) return;
      fireEvent.change(slider, { target: { value: String(next) } });
      m.lastTouched = op.i;
      if (m.mode === "percentage") m.percent[op.i] = percentText(next * 100);
      else m.fixed[op.i] = centsText(next);
      return;
    }
    case "fill": {
      const fill = container.querySelector(
        m.mode === "percentage" ? '[data-testid="percent-helpers-fill"]' : '[data-testid="fixed-amount-fill"]',
      );
      if (m.mode === "equal" || fill === null) return;
      const view = viewOf(m, itemCents);
      const target = m.lastTouched ?? 0;
      fireEvent.click(fill);
      if (m.mode === "percentage") {
        const basisPoints = basisPointsOf(view.percent);
        const remaining = Math.max(0, FULL_PERCENT_BASIS_POINTS - sum(basisPoints));
        m.percent[target] = percentText(Math.min(FULL_PERCENT_BASIS_POINTS, basisPoints[target] + remaining));
      } else {
        const cents = view.fixed.map((text) => {
          const parsed = parseExpenseCentsText(text, PLAIN_FIXED);
          return parsed.ok ? parsed.value : 0;
        });
        const remaining = Math.max(0, itemCents - sum(cents));
        m.fixed[target] = centsText(cents[target] + remaining);
      }
      return;
    }
    case "done": {
      fireEvent.click(must(container.querySelector(`button[aria-label="Concluir divisão de ${ITEM_NAME}"]`)));
      m.timerKey = null;
      const draft = draftOf(m, itemCents);
      if (draft !== null && keyOf(draft) !== m.savedKey) saveDraft(m, draft);
      m.closes += 1;
      return;
    }
    case "wait": {
      act(() => {
        vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
      });
      const draft = draftOf(m, itemCents);
      if (m.timerKey !== null && draft !== null) saveDraft(m, draft);
      m.timerKey = null;
      return;
    }
  }
}

function runSession(itemCents: number, ops: Op[]): void {
  cleanup();
  const onSave = vi.fn<Save>();
  const onClose = vi.fn<() => void>();
  const { container } = render(
    <ItemDivisionEditor
      itemId={ITEM_ID}
      itemName={ITEM_NAME}
      itemCents={itemCents}
      participants={PEOPLE}
      value={null}
      onSave={onSave}
      onClose={onClose}
    />,
  );
  const h: Harness = { container, itemCents, onSave, onClose };
  const m = initialModel();
  expectInStep(h, m);
  for (const op of ops) {
    applyOp(h, m, op);
    trackAutosave(m, itemCents);
    expectInStep(h, m);
  }
}

const indexArb = fc.integer({ min: 0, max: PEOPLE.length - 1 });
const percentTextArb = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 100 }).map(String) },
  {
    weight: 3,
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 99 }))
      .map(([whole, cents]) => `${whole},${String(cents).padStart(2, "0")}`),
  },
  { weight: 1, arbitrary: fc.constantFrom("", "abc", "12,345", "101", "-5", "1,2,3", "1e2") },
);
const fixedTextArb = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 300 }).map(String) },
  {
    weight: 3,
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 300 }), fc.integer({ min: 0, max: 99 }))
      .map(([reais, cents]) => `${reais},${String(cents).padStart(2, "0")}`),
  },
  { weight: 1, arbitrary: fc.constantFrom("", "abc", "1,234", "-1", "1,2,3") },
);
const opArb: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.constantFrom<DivisionMethod>("equal", "percentage", "fixed").map((mode): Op => ({ kind: "mode", mode })),
  },
  { weight: 2, arbitrary: indexArb.map((i): Op => ({ kind: "toggle", i })) },
  { weight: 1, arbitrary: fc.constant<Op>({ kind: "selectAll" }) },
  { weight: 1, arbitrary: fc.constant<Op>({ kind: "selectNone" }) },
  {
    weight: 4,
    arbitrary: fc
      .record({ i: indexArb, percent: percentTextArb, fixed: fixedTextArb })
      .map((v): Op => ({ kind: "type", ...v })),
  },
  {
    weight: 2,
    arbitrary: fc
      .record({ i: indexArb, sample: fc.integer({ min: 0, max: 1_000_000 }) })
      .map((v): Op => ({ kind: "slide", ...v })),
  },
  { weight: 2, arbitrary: fc.constant<Op>({ kind: "fill" }) },
  { weight: 1, arbitrary: fc.constant<Op>({ kind: "done" }) },
  { weight: 2, arbitrary: fc.constant<Op>({ kind: "wait" }) },
  {
    weight: 3,
    arbitrary: fc
      .record({ i: indexArb, delta: fc.integer({ min: -150, max: 150 }) })
      .map((v): Op => ({ kind: "close", ...v })),
  },
);
const sessionArb = fc.record({
  itemCents: fc.integer({ min: 1, max: 60_000 }),
  ops: fc.array(opArb, { minLength: 1, maxLength: 12 }),
});

describe("ItemDivisionEditor properties", () => {
  it("keeps shares, previews, status and saves in step across random interactions", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      fc.assert(
        fc.property(sessionArb, ({ itemCents, ops }) => runSession(itemCents, ops)),
        propertyConfig(300),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
