import * as z from "zod/mini";

const FailureCode = z.enum([
  "unauthenticated",
  "invalid_argument",
  "apple_code_rejected",
  "apple_identity_mismatch",
  "account_deleted",
  "apple_rate_limited",
  "apple_unavailable",
]);

const AppleCredentialResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), code: FailureCode }),
]);

export type AppleCredentialResponse = z.output<typeof AppleCredentialResponseSchema>;

export function decodeAppleCredentialResponse(raw: unknown): AppleCredentialResponse | null {
  const parsed = AppleCredentialResponseSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
