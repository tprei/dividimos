import type * as z from "zod/mini";
import { JsonObject, issuePath } from "@/shared/kernel/wire";
import { CryptoError } from "./crypto-error";

export function canonicalRecord(raw: unknown, keys: readonly string[], what: string): Record<string, unknown> {
  const result = JsonObject.safeParse(raw);
  if (!result.success) throw new CryptoError("malformed", `${what} is not an object`);
  const present = Object.keys(result.data);
  if (present.length !== keys.length || present.some((key, index) => key !== keys[index])) {
    throw new CryptoError("malformed", `${what} keys are not canonical`);
  }
  return result.data;
}

export function capsuleFields<S extends z.ZodMiniType>(schema: S, raw: unknown, what: string): z.output<S> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const path = issuePath(result.error.issues[0], []);
    const subject = path.length === 0 ? what : `${what} ${path.join(".")}`;
    throw new CryptoError("malformed", `${subject} is invalid`);
  }
  return result.data;
}
