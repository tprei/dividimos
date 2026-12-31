import type { OnboardingAck } from "@/account/domain/onboarding-ack";
import { wireDecoder } from "@/shared/kernel/wire";
import * as z from "zod/mini";

const OnboardingAckSchema = z.strictObject({
  kind: z.enum(["completed", "already_completed"]),
}) satisfies z.ZodMiniType<OnboardingAck>;

export const decodeOnboardingAck = wireDecoder(OnboardingAckSchema);
