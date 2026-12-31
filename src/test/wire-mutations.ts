export const WIRE_PROBES: readonly (readonly [label: string, value: unknown])[] = [
  ["undefined", undefined],
  ["null", null],
  ["true", true],
  ["0", 0],
  ["-1", -1],
  ["1", 1],
  ["1.5", 1.5],
  ["2^31", 2 ** 31],
  ["2^53", 2 ** 53],
  ["NaN", Number.NaN],
  ["empty", ""],
  ["x", "x"],
  ["bytea", "\\x00"],
  ["badBytea", "\\xzz"],
  ["array", []],
  ["object", {}],
];

export function wireMutations(
  valid: Readonly<Record<string, unknown>>,
): { label: string; value: Record<string, unknown> }[] {
  const keys = Object.keys(valid);
  const deletions = keys.map((key) => ({
    label: `-${key}`,
    value: Object.fromEntries(Object.entries(valid).filter(([name]) => name !== key)),
  }));
  const extra = [{ label: "+extra", value: { ...valid, extra: 1 } }];
  const probes = keys.flatMap((key) =>
    WIRE_PROBES.map(([probeLabel, value]) => ({
      label: `${key}=${probeLabel}`,
      value: { ...valid, [key]: value },
    })),
  );
  return [...deletions, ...extra, ...probes];
}

export function acceptedMutations(
  valid: Readonly<Record<string, unknown>>,
  accepts: (mutated: Record<string, unknown>) => boolean,
): string[] {
  return wireMutations(valid)
    .filter((mutation) => accepts(mutation.value))
    .map((mutation) => mutation.label);
}
