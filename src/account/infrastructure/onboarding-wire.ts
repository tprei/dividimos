import type { OnboardingAck } from "@/account/domain/onboarding-ack";
import { type Path, type WireIssue, decodeWire } from "@/shared/kernel/wire";
import type { ValidationResult } from "@/shared/kernel/result";
import * as z from "zod/mini";

const OnboardingAckSchema = z.strictObject({
  kind: z.enum(["completed", "already_completed"]),
}) satisfies z.ZodMiniType<OnboardingAck>;

export function decodeOnboardingAck(
  raw: unknown,
  path: Path = [],
): ValidationResult<OnboardingAck, WireIssue> {
  return decodeWire(OnboardingAckSchema, raw, path);
}
