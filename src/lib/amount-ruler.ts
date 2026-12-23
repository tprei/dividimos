/** Cents between two ticks, finest first. */
const STEPS = [
  1, 10, 50, 100, 500, 1_000, 5_000, 10_000, 50_000, 100_000, 500_000,
] as const;
/** More ticks than this and the whole amount no longer fits in a few swipes. */
const MAX_TICKS = 300;
/** How many ticks away the half and the whole pull the ruler in. */
const MAGNET_TICKS = 1.6;

/** The finest step that keeps the whole amount within a few swipes. */
export function rulerStep(maxCents: number): number {
  return STEPS.find((step) => maxCents <= step * MAX_TICKS) ?? STEPS[STEPS.length - 1];
}

/** Half of an amount, rounded up so paying it twice settles everything. */
export function halfCents(cents: number): number {
  return Math.ceil(cents / 2);
}

/** Below this, half is not worth a shortcut of its own. */
const MIN_HALVED_CENTS = 200;

export function hasHalf(maxCents: number): boolean {
  return maxCents >= MIN_HALVED_CENTS;
}

/** The amount a position on the ruler stands for: the half and the whole catch it, everything else rounds to a tick. */
export function snapToRuler(positionCents: number, maxCents: number): number {
  const step = rulerStep(maxCents);
  const reach = step * MAGNET_TICKS;
  if (Math.abs(positionCents - maxCents) < reach) return maxCents;
  if (hasHalf(maxCents) && Math.abs(positionCents - halfCents(maxCents)) < reach) return halfCents(maxCents);
  return Math.min(maxCents, Math.max(step, Math.round(positionCents / step) * step));
}

/** The next tick for a keyboard, `ticks` away from an amount that may sit between two. */
export function moveOnRuler(cents: number, ticks: number, maxCents: number): number {
  const step = rulerStep(maxCents);
  const base = ticks > 0 ? Math.floor(cents / step) : Math.ceil(cents / step);
  return Math.min(maxCents, Math.max(Math.min(step, maxCents), (base + ticks) * step));
}

const whole = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A tick's caption in reais, without cents when it has none. */
export function rulerLabel(cents: number): string {
  return (cents % 100 === 0 ? whole : exact).format(cents / 100);
}
