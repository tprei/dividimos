import * as z from "zod/mini";

export type AccountDeletionWarning = {
  id: string;
  name: string;
  state: "outstanding" | "unavailable";
};

export type AccountDeletionPreview = { affectedGroups: AccountDeletionWarning[] };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

const UuidString = z.custom<string>(isUuid);

const AccountDeletionResponseSchema = z.union([
  z.object({ ok: z.literal(true), userId: UuidString }),
  z.object({
    ok: z.literal(false),
    code: z.enum(["unauthenticated", "invalid_argument", "apple_reauthorization_required"]),
  }),
  z.object({ ok: z.literal(false), code: z.literal("deletion_failed"), retryable: z.literal(true) }),
  z.object({
    ok: z.literal(false),
    code: z.enum(["apple_revoke_failed", "auth_delete_failed"]),
    retryable: z.literal(true),
    userId: UuidString,
  }),
]);

export type AccountDeletionResponse = z.output<typeof AccountDeletionResponseSchema>;

export function decodeAccountDeletionResponse(raw: unknown): AccountDeletionResponse | null {
  const parsed = AccountDeletionResponseSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
