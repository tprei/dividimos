import type { ValidationResult } from "@/shared/kernel/result";

export function okValue<T, E>(result: ValidationResult<T, E>): T {
  if (!result.ok) throw new Error(`expected a value, got ${JSON.stringify(result.issue)}`);
  return result.value;
}

export function issueOf<T, E>(result: ValidationResult<T, E>): E {
  if (result.ok) throw new Error(`expected an issue, got ${JSON.stringify(result.value)}`);
  return result.issue;
}
