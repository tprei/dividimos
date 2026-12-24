import { ROOM_TICKS_PER_MILLIUNIT } from "@/rooms/domain/room-division";
import {
  formatExpenseQuantity,
  type ExpenseQuantity,
} from "@/shared/kernel/quantity";

/**
 * Human-readable room quantities.
 *
 * Claims are stored as integer ticks so that a third of an item is exact:
 * 120 ticks per milliunit means one whole item is 120_000 ticks and every
 * common fraction divides it without a remainder. Decimal text cannot express
 * those values — a third would print as `0,333` and stop adding up — so a
 * quantity that is not a clean decimal is shown as the reduced fraction it
 * actually is.
 */

/** Ticks in one whole item. */
export const TICKS_PER_UNIT = 1_000 * ROOM_TICKS_PER_MILLIUNIT;

export const MULTI_UNIT_MILLIUNITS = 2_000;

export function isPartialUnitClaim(ticks: number): boolean {
  return ticks % TICKS_PER_UNIT !== 0;
}

/** Denominators that read as fractions rather than as an odd ratio. */
const FAMILIAR_DENOMINATORS = new Set([2, 3, 4, 5, 6, 8, 10]);

/** Largest reduced denominator still printed as an exact fraction. */
const MAX_EXACT_DENOMINATOR = 120;

/** Shares the sheet spells with a glyph instead of a plain `k/n` ratio. */
const FRACTION_GLYPHS: Record<string, string> = {
  "1/3": "⅓",
  "2/3": "⅔",
  "1/4": "¼",
  "3/4": "¾",
  "1/5": "⅕",
  "2/5": "⅖",
  "3/5": "⅗",
  "4/5": "⅘",
  "1/6": "⅙",
  "5/6": "⅚",
  "1/8": "⅛",
  "3/8": "⅜",
  "5/8": "⅝",
  "7/8": "⅞",
};

/** Whole percents, as in `"37%"`. */
const WHOLE_PERCENT = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  maximumFractionDigits: 0,
});

/** Item counts with at most two decimals, as in `"1,29"`. */
const APPROX_UNITS = new Intl.NumberFormat("pt-BR", {
  maximumFractionDigits: 2,
});

export type ClaimPartKind = "half" | "third" | "quarter" | "rest";

export type ClaimStepper = {
  wholeUnits: boolean;
  minusTicks: number | null;
  plusTicks: number | null;
  parts: {
    kind: ClaimPartKind;
    ticks: number;
    disabled: boolean;
    selected: boolean;
  }[];
};

type ClaimSteps = Pick<ClaimStepper, "minusTicks" | "plusTicks">;

function assertRoomQuantity(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`invalid ${name}: ${value}`);
  }
}

function greatestCommonDivisor(left: number, right: number): number {
  let a = left;
  let b = right;
  while (b !== 0) {
    const next = a % b;
    a = b;
    b = next;
  }
  return a;
}

/**
 * Reduced `k/n` over denominators 2 to 12 whose exact cut `ticks` lands on:
 * `ticks` equals the floor or the ceiling of `k * capacity / n`. Null when no
 * fraction of at most twelve parts is that close.
 */
function exactUnitFraction(
  ticks: number,
  capacityTicks: number,
): { numerator: number; denominator: number } | null {
  for (let denominator = 2; denominator <= 12; denominator += 1) {
    for (let numerator = 1; numerator < denominator; numerator += 1) {
      if (greatestCommonDivisor(numerator, denominator) !== 1) continue;
      const exactTicks = (numerator * capacityTicks) / denominator;
      if (
        Math.floor(exactTicks) === ticks ||
        Math.ceil(exactTicks) === ticks
      ) {
        return { numerator, denominator };
      }
    }
  }
  return null;
}

/**
 * Format claim ticks as a quantity of items: `"1"`, `"1,5"`, `"1/3"`,
 * `"8/15"`, `"1/7"`, `"≈1,29"`. Values main already printed keep their text:
 * familiar fractions below one item, whole-milliunit decimals, then exact
 * fractions up to 120 parts. Even-split remainders read as the fraction they
 * land on; anything else is a two-decimal approximation that never reads as
 * zero. Rejects values that cannot come from a decoded room, because a
 * negative or fractional tick count is a bug to surface rather than a number
 * to round away.
 */
export function formatRoomTicks(ticks: number): string {
  if (!Number.isSafeInteger(ticks) || ticks < 0) {
    throw new RangeError(`invalid claim ticks: ${ticks}`);
  }
  if (ticks === 0) return "0";
  if (ticks % TICKS_PER_UNIT === 0) {
    return String(ticks / TICKS_PER_UNIT);
  }

  const divisor = greatestCommonDivisor(ticks, TICKS_PER_UNIT);
  const numerator = ticks / divisor;
  const denominator = TICKS_PER_UNIT / divisor;
  // Below one item a fraction is what people say out loud: "metade", "um
  // terço". Above it "1,5" reads better than "3/2".
  if (ticks < TICKS_PER_UNIT && FAMILIAR_DENOMINATORS.has(denominator)) {
    return `${numerator}/${denominator}`;
  }
  if (ticks % ROOM_TICKS_PER_MILLIUNIT === 0) {
    const milliunits = (ticks / ROOM_TICKS_PER_MILLIUNIT) as ExpenseQuantity;
    return formatExpenseQuantity(milliunits);
  }
  if (denominator <= MAX_EXACT_DENOMINATOR) {
    return `${numerator}/${denominator}`;
  }
  if (ticks < TICKS_PER_UNIT) {
    const fraction = exactUnitFraction(ticks, TICKS_PER_UNIT);
    if (fraction) {
      return `${fraction.numerator}/${fraction.denominator}`;
    }
  }
  const approximate = APPROX_UNITS.format(ticks / TICKS_PER_UNIT);
  if (approximate === "0") return "<0,01";
  return `≈${approximate}`;
}

/** Whole percent of a partial share that never reads as none or all of it. */
function partialPercentLabel(ticks: number, capacityTicks: number): string {
  const label = WHOLE_PERCENT.format(ticks / capacityTicks);
  if (ticks > 0 && label === WHOLE_PERCENT.format(0)) return "<1%";
  if (ticks < capacityTicks && label === WHOLE_PERCENT.format(1)) return ">99%";
  return label;
}

/** Shared spoken quantity for a claim; single-line fractions are relative to its capacity. */
export function claimQuantityLabel(quantityMilliunits: number, ticks: number): string {
  assertRoomQuantity(quantityMilliunits, "quantity milliunits");
  assertRoomQuantity(ticks, "claim ticks");
  if (quantityMilliunits >= MULTI_UNIT_MILLIUNITS) {
    return ticks % ROOM_TICKS_PER_MILLIUNIT === 0
      ? formatExpenseQuantity((ticks / ROOM_TICKS_PER_MILLIUNIT) as ExpenseQuantity)
      : formatRoomTicks(ticks);
  }
  const capacity = quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT;
  if (capacity > 0) {
    if (ticks === capacity) return "inteira";
    if (ticks === capacity / 2) return "metade";
    const fraction = exactUnitFraction(ticks, capacity);
    if (fraction) {
      const ratio = `${fraction.numerator}/${fraction.denominator}`;
      return FRACTION_GLYPHS[ratio] ?? ratio;
    }
    return partialPercentLabel(ticks, capacity);
  }
  return formatRoomTicks(ticks);
}

/** Stepper bounds for one participant's claim on a line: whole-unit or single-line steps, and the part chips. */
export function claimStepperFor(input: {
  quantityMilliunits: number;
  savedTicks: number;
  availableTicks: number;
}): ClaimStepper {
  const { quantityMilliunits, savedTicks, availableTicks } = input;
  assertRoomQuantity(quantityMilliunits, "quantity milliunits");
  assertRoomQuantity(savedTicks, "saved claim ticks");
  assertRoomQuantity(availableTicks, "available claim ticks");
  const capacityTicks = quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT;
  assertRoomQuantity(capacityTicks, "quantity ticks");

  const limitTicks = savedTicks + availableTicks;
  const wholeUnits = quantityMilliunits >= MULTI_UNIT_MILLIUNITS;
  const steps = wholeUnits
    ? wholeUnitSteps(savedTicks, limitTicks)
    : singleLineSteps(savedTicks, capacityTicks, limitTicks);
  const partBase = wholeUnits ? TICKS_PER_UNIT : capacityTicks;
  const fractionParts: { kind: ClaimPartKind; ticks: number }[] = [
    { kind: "half", ticks: partBase / 2 },
    { kind: "third", ticks: partBase / 3 },
    { kind: "quarter", ticks: partBase / 4 },
  ];
  const restTicks = wholeUnits ? limitTicks % TICKS_PER_UNIT : limitTicks;
  if (
    limitTicks % TICKS_PER_UNIT !== 0 &&
    restTicks < partBase &&
    fractionParts.every((part) => part.ticks !== restTicks)
  ) {
    fractionParts.push({ kind: "rest", ticks: restTicks });
  }

  return {
    wholeUnits,
    minusTicks: steps.minusTicks,
    plusTicks: steps.plusTicks,
    parts: fractionParts.map((part) => ({
      ...part,
      disabled: part.ticks > limitTicks,
      selected: part.ticks === savedTicks,
    })),
  };
}

function wholeUnitSteps(savedTicks: number, limitTicks: number): ClaimSteps {
  const unitOffset = savedTicks % TICKS_PER_UNIT;
  const stepBackTicks = unitOffset === 0 ? TICKS_PER_UNIT : unitOffset;
  const nextUnitTicks = savedTicks - unitOffset + TICKS_PER_UNIT;
  return {
    minusTicks: savedTicks === 0 ? null : savedTicks - stepBackTicks,
    plusTicks: nextUnitTicks <= limitTicks ? nextUnitTicks : null,
  };
}

function singleLineSteps(
  savedTicks: number,
  capacityTicks: number,
  limitTicks: number,
): ClaimSteps {
  const fitsWhole = capacityTicks <= limitTicks && savedTicks !== capacityTicks;
  return {
    minusTicks: savedTicks === 0 ? null : 0,
    plusTicks: fitsWhole ? capacityTicks : null,
  };
}
