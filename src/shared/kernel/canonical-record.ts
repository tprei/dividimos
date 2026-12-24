import type { z } from "zod/mini";
import { JsonObject, issuePath } from "@/shared/kernel/wire";
import { E2eeError } from "./crypto-error";

export function canonicalRecord(raw: unknown, keys: readonly string[], what: string): Record<string, unknown> {
  const result = JsonObject.safeParse(raw);
  if (!result.success) throw new E2eeError("malformed", `${what} is not an object`);
  const present = Object.keys(result.data);
  if (present.length !== keys.length || present.some((key, index) => key !== keys[index])) {
    throw new E2eeError("malformed", `${what} keys are not canonical`);
  }
  return result.data;
}

export function capsuleFields<S extends z.ZodMiniType>(schema: S, raw: unknown, what: string): z.output<S> {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const path = issuePath(result.error.issues[0], []);
    const subject = path.length === 0 ? what : `${what} ${path.join(".")}`;
    throw new E2eeError("malformed", `${subject} is invalid`);
  }
  return result.data;
}
