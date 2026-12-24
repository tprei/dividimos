import { NextResponse } from "next/server";
import { z } from "zod/mini";
import { createClient } from "@/shared/backend/supabase-server";
import { createAdminClient } from "@/shared/backend/supabase-admin";
import {
  ServerSecretError,
  hashEndpoint,
  sealServerSecret,
  type ServerSecretScope,
} from "@/shared/backend/server-secrets";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { enforceRateLimit } from "@/shared/backend/rate-limit";
import { AppError } from "@/shared/backend/api-error";
import { validateWebSubscription } from "@/notifications/server/check-endpoint";

const SubscribeBodySchema = z.object({
  channel: z.optional(z.unknown()),
  token: z.optional(z.unknown()),
  subscription: z.optional(z.unknown()),
});

const FCM_TOKEN_PATTERN = /^[A-Za-z0-9_:\-]+$/;
const FCM_TOKEN_MAX_LENGTH = 4096;

function sealSubscription(
  scope: ServerSecretScope,
  plaintext: string,
): string | NextResponse {
  try {
    return sealServerSecret(scope, plaintext);
  } catch (error) {
    if (error instanceof ServerSecretError) {
      console.error("[push/subscribe] seal failed:", error.message);
      return NextResponse.json(
        { error: "Serviço temporariamente indisponível" },
        { status: 503 },
      );
    }
    throw error;
  }
}

export async function POST(request: Request) {
  const supabase = await createClient();

  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError || !claimsData) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }
  const userId = claimsData.claims.sub;

  let body: z.output<typeof SubscribeBodySchema>;
  try {
    const parsed: unknown = await request.json();
    const subscribeBody = SubscribeBodySchema.safeParse(parsed);
    if (!subscribeBody.success) {
      return NextResponse.json({ error: "Subscription inválida" }, { status: 400 });
    }
    body = subscribeBody.data;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  try {
    await enforceRateLimit("push.subscribe", userId);
  } catch (error) {
    if (error instanceof AppError && error.code === "RATE_LIMIT_EXCEEDED") {
      return NextResponse.json(
        { error: "Muitas requisições. Tente novamente em alguns segundos." },
        { status: 429 },
      );
    }
    if (!(error instanceof AppError && error.code === "RATE_LIMIT_UNAVAILABLE")) {
      console.error("[push/subscribe] unexpected rate-limit failure:", error);
    }
    return NextResponse.json(
      { error: "Serviço temporariamente indisponível" },
      { status: 503 },
    );
  }

  const channel = body.channel === "fcm" ? "fcm" : "web";
  const admin = createAdminClient();

  if (channel === "fcm") {
    if (
      typeof body.token !== "string" ||
      body.token.length === 0 ||
      body.token.length > FCM_TOKEN_MAX_LENGTH ||
      !FCM_TOKEN_PATTERN.test(body.token)
    ) {
      return NextResponse.json({ error: "Token FCM inválido" }, { status: 400 });
    }

    const tokenDigest = hashEndpoint(body.token);
    const sealed = sealSubscription(
      {
        kind: "push-subscription",
        userId,
        channel: "fcm",
        endpointDigest: fromPgBytea(tokenDigest),
      },
      body.token,
    );
    if (typeof sealed !== "string") return sealed;
    const { error } = await admin.rpc("claim_push_subscription", {
      p_user_id: userId,
      p_channel: "fcm",
      p_endpoint_digest: tokenDigest,
      p_subscription_encrypted: sealed,
    });

    if (error) {
      if (error.message === "account_deleted") {
        return NextResponse.json({ error: "account_deleted" }, { status: 403 });
      }
      console.error("[push/subscribe] claim failed:", error);
      return NextResponse.json(
        { error: "Erro ao salvar subscription" },
        { status: 500 },
      );
    }

    return NextResponse.json({ ok: true });
  }

  const validation = await validateWebSubscription(body.subscription);
  if (!validation.ok) {
    return NextResponse.json(
      {
        error:
          validation.reason === "resolution_failed"
            ? "Não foi possível validar o endpoint agora"
            : "Subscription inválida",
      },
      { status: validation.reason === "resolution_failed" ? 503 : 400 },
    );
  }
  const subscription = validation.value;

  const endpointDigest = hashEndpoint(subscription.endpoint);
  const sealed = sealSubscription(
    {
      kind: "push-subscription",
      userId,
      channel: "web",
      endpointDigest: fromPgBytea(endpointDigest),
    },
    JSON.stringify(subscription),
  );
  if (typeof sealed !== "string") return sealed;
  const { error } = await admin.rpc("claim_push_subscription", {
    p_user_id: userId,
    p_channel: "web",
    p_endpoint_digest: endpointDigest,
    p_subscription_encrypted: sealed,
  });

  if (error) {
    if (error.message === "account_deleted") {
      return NextResponse.json({ error: "account_deleted" }, { status: 403 });
    }
    console.error("[push/subscribe] claim failed:", error);
    return NextResponse.json(
      { error: "Erro ao salvar subscription" },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true });
}
