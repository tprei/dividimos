/** A slice of a circle, clockwise from the top. */
export interface CirclePart {
  startDegrees: number;
  sweepDegrees: number;
}

/** Each line of the circle and the gap after it, in degrees. They are uneven on purpose, and add up to 360. */
const LARGE = [34, 12, 16, 18, 26, 10, 12, 14, 40, 11, 18, 20, 22, 9, 30, 15, 10, 13, 17, 13];
/** A small face has fewer lines, or its gaps would close. */
const SMALL = [46, 18, 20, 24, 34, 17, 16, 22, 52, 19, 26, 26, 22, 18];

function linesOf(pattern: readonly number[]): CirclePart[] {
  let startDegrees = 0;
  return pattern.flatMap((sweepDegrees, index) => {
    const line = { startDegrees, sweepDegrees };
    startDegrees += sweepDegrees;
    return index % 2 === 0 ? [line] : [];
  });
}

export const BROKEN_CIRCLE = { large: linesOf(LARGE), small: linesOf(SMALL) };

function middleOf({ startDegrees, sweepDegrees }: CirclePart): number {
  return startDegrees + sweepDegrees / 2;
}

function degreesApart(one: number, other: number): number {
  const apart = Math.abs(one - other) % 360;
  return Math.min(apart, 360 - apart);
}

/** The lines that fall in a part of the circle. The smallest part still has the line closest to it. */
export function linesIn(lines: readonly CirclePart[], part: CirclePart): ReadonlySet<CirclePart> {
  const middle = middleOf(part);
  const inside = lines.filter((line) => degreesApart(middleOf(line), middle) <= part.sweepDegrees / 2);
  if (inside.length > 0) return new Set(inside);
  const closestFirst = lines.toSorted((a, b) => degreesApart(middleOf(a), middle) - degreesApart(middleOf(b), middle));
  return new Set(closestFirst.slice(0, 1));
}

/** The SVG path of the lines around a box of `size`, drawn `width` thick. */
export function linesPath(lines: readonly CirclePart[], size: number, width: number): string {
  const radius = (size - width) / 2;
  const point = (degrees: number) => {
    const angle = ((degrees - 90) * Math.PI) / 180;
    return `${(size / 2 + radius * Math.cos(angle)).toFixed(2)} ${(size / 2 + radius * Math.sin(angle)).toFixed(2)}`;
  };
  return lines
    .map(
      ({ startDegrees, sweepDegrees }) =>
        `M${point(startDegrees)}A${radius} ${radius} 0 0 1 ${point(startDegrees + sweepDegrees)}`,
    )
    .join("");
}
