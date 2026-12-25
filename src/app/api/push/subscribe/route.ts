import { NextResponse } from "next/server";
import * as z from "zod/mini";
import { validateWebSubscription } from "@/notifications/server/check-endpoint";
import { AppError } from "@/shared/backend/api-error";
import { refusal, signedInRoute } from "@/shared/backend/api-route";
import { enforceRateLimit } from "@/shared/backend/rate-limit";
import { hashEndpoint, sealServerSecret, ServerSecretError } from "@/shared/backend/server-secrets";
import { createAdminClient } from "@/shared/backend/supabase-admin";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { WireString } from "@/shared/kernel/wire";

const BodySchema = z.object({
  channel: z.optional(z.unknown()),
  token: z.optional(z.unknown()),
  subscription: z.optional(z.unknown()),
});
const FcmTokenSchema = WireString.check(z.maxLength(4096), z.regex(/^[A-Za-z0-9_:\-]+$/));

export const POST = signedInRoute(async (request, userId) => {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return refusal("JSON inválido", 400);
  }
  const body = BodySchema.safeParse(raw);
  if (!body.success) return refusal("Subscription inválida", 400);

  const limited = await refuseOverLimit(userId);
  if (limited) return limited;

  if (body.data.channel === "fcm") {
    const token = FcmTokenSchema.safeParse(body.data.token);
    if (!token.success) return refusal("Token FCM inválido", 400);
    return claimSubscription(userId, "fcm", token.data, token.data);
  }

  const validation = await validateWebSubscription(body.data.subscription);
  if (!validation.ok) {
    return validation.reason === "resolution_failed"
      ? refusal("Não foi possível validar o endpoint agora", 503)
      : refusal("Subscription inválida", 400);
  }
  return claimSubscription(userId, "web", validation.value.endpoint, JSON.stringify(validation.value));
});

async function refuseOverLimit(userId: string): Promise<Response | null> {
  try {
    await enforceRateLimit("push.subscribe", userId);
    return null;
  } catch (error) {
    const code = error instanceof AppError ? error.code : null;
    if (code === "RATE_LIMIT_EXCEEDED") {
      return refusal("Muitas requisições. Tente novamente em alguns segundos.", 429);
    }
    if (code !== "RATE_LIMIT_UNAVAILABLE") {
      console.error("[push/subscribe] unexpected rate-limit failure:", error);
    }
    return refusal("Serviço temporariamente indisponível", 503);
  }
}

/** Stores what the sender needs, sealed for this account, channel and endpoint. */
async function claimSubscription(
  userId: string,
  channel: "web" | "fcm",
  endpoint: string,
  subscription: string,
): Promise<Response> {
  const digest = hashEndpoint(endpoint);
  let sealed: string;
  try {
    sealed = sealServerSecret(
      { kind: "push-subscription", userId, channel, endpointDigest: fromPgBytea(digest) },
      subscription,
    );
  } catch (error) {
    if (!(error instanceof ServerSecretError)) throw error;
    console.error("[push/subscribe] seal failed:", error.message);
    return refusal("Serviço temporariamente indisponível", 503);
  }

  const { error } = await createAdminClient().rpc("claim_push_subscription", {
    p_user_id: userId,
    p_channel: channel,
    p_endpoint_digest: digest,
    p_subscription_encrypted: sealed,
  });
  if (error?.message === "account_deleted") return refusal("account_deleted", 403);
  if (error) {
    console.error("[push/subscribe] claim failed:", error);
    return refusal("Erro ao salvar subscription", 500);
  }
  return NextResponse.json({ ok: true });
}
