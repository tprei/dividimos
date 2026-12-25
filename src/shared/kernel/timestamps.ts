import { WireString, rejectAt, type Path, type WireIssue, decodeWire } from "@/shared/kernel/wire";
import type { ValidationResult } from "@/shared/kernel/result";
import * as z from "zod/mini";

/**
 * Cursors are compared against PostgreSQL `(created_at, id)` tuples, so the
 * timestamp must survive the round trip at full microsecond precision.
 * Date-based parsing truncates to milliseconds and would skip or repeat rows
 * sharing a millisecond, so this normalizes the text instead.
 */
export const CanonicalTimestamp = z.pipe(
  WireString,
  z.transform((raw, ctx) => canonicalTimestampText(raw) ?? rejectAt(ctx, [])),
);

function canonicalTimestampText(raw: string): string | null {
  const match =
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(raw);
  if (!match) return null;

  const [, date, time, fraction = "", zone] = match;
  if (fraction.length > 6) return null;
  if (zone !== "Z" && !/^[+-]00(?::?00)?$/.test(zone)) return null;

  return `${date}T${time}.${fraction.padEnd(6, "0")}Z`;
}

export function canonicalizeTimestamp(
  raw: unknown,
  path: Path,
): ValidationResult<string, WireIssue> {
  return decodeWire(CanonicalTimestamp, raw, path);
}
