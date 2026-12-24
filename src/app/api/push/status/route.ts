import { NextResponse } from "next/server";
import { refusal, signedInRoute } from "@/shared/backend/api-route";
import { hashEndpoint } from "@/shared/backend/server-secrets";
import { createAdminClient } from "@/shared/backend/supabase-admin";

/**
 * Does the signed-in account currently own this endpoint?
 *
 * The UI cannot answer this from browser state: a subscription can exist
 * locally while the server row belongs to another account or is gone, and
 * both cases must read as not subscribed for the caller.
 */
export const POST = signedInRoute(async (request, userId) => {
  let body: { endpoint?: unknown; token?: unknown; channel?: unknown };
  try {
    body = await request.json();
  } catch {
    return refusal("JSON inválido", 400);
  }

  const identity = body.channel === "fcm" ? body.token : body.endpoint;
  if (typeof identity !== "string" || identity.length === 0) return refusal("Endpoint obrigatório", 400);

  const { data, error } = await createAdminClient()
    .from("push_subscriptions")
    .select("user_id")
    .eq("endpoint_digest", hashEndpoint(identity))
    .maybeSingle();
  if (error) {
    console.error("[push/status] lookup failed:", error);
    return refusal("Erro ao consultar subscription", 500);
  }
  return NextResponse.json({ subscribed: data?.user_id === userId });
});
