import * as z from "zod/mini";
import { fromPgBytea } from "@/shared/kernel/bytes";
import type { ValidationResult } from "@/shared/kernel/result";

export type Path = readonly (string | number)[];

export function ok<T>(value: T): ValidationResult<T, WireIssue> {
  return { ok: true, value };
}

export function fail<T>(path: Path): ValidationResult<T, WireIssue> {
  return { ok: false, issue: { code: "invalid_wire", path } };
}

export function issuePath(issue: z.core.$ZodIssue, base: Path): Path {
  const path = [...base, ...issue.path.map((segment) => (typeof segment === "number" ? segment : String(segment)))];
  return issue.code === "unrecognized_keys" ? [...path, issue.keys[0]] : path;
}

export function decodeWire<S extends z.ZodMiniType>(
  schema: S,
  raw: unknown,
  path: Path = [],
): ValidationResult<z.output<S>, WireIssue> {
  const result = schema.safeParse(raw);
  return result.success ? ok(result.data) : fail(issuePath(result.error.issues[0], path));
}

export function wireDecoder<S extends z.ZodMiniType>(
  schema: S,
): (raw: unknown, path?: Path) => ValidationResult<z.output<S>, WireIssue> {
  return (raw, path = []) => decodeWire(schema, raw, path);
}

export function rejectAt(ctx: z.core.ParsePayload, path: Path): never {
  ctx.issues.push({ code: "custom", path: [...path], input: ctx.value, message: "invalid" });
  return z.NEVER;
}

export const WireString = z.string();
export const WireId = z.string().check(z.minLength(1));
export const WireBool = z.boolean();
export const WireInt = z.number().check(z.refine(Number.isInteger));
export const PgByteaHex = z.string().check(z.regex(/^\\x([0-9a-f]{2})+$/));
export const PgByteaBytes = z.pipe(PgByteaHex, z.transform(fromPgBytea));
const ObjectShape = z.object({});
export const JsonObject = z.custom<Record<string, unknown>>((value) => ObjectShape.safeParse(value).success);

export function pgByteaWithin(minBytes: number, maxBytes: number) {
  return PgByteaHex.check(z.refine((hex) => (hex.length - 2) / 2 >= minBytes && (hex.length - 2) / 2 <= maxBytes));
}

export interface WireIssue {
  code: "invalid_wire";
  path: readonly (string | number)[];
}
