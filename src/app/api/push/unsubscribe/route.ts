import { NextResponse } from "next/server";
import * as z from "zod/mini";
import { refusal, signedInRoute } from "@/shared/backend/api-route";
import { hashEndpoint } from "@/shared/backend/server-secrets";
import { createAdminClient } from "@/shared/backend/supabase-admin";

const BodySchema = z.object({
  channel: z.optional(z.unknown()),
  token: z.optional(z.unknown()),
  endpoint: z.optional(z.unknown()),
});

export const POST = signedInRoute(async (request, userId) => {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return refusal("JSON inválido", 400);
  }
  const body = BodySchema.safeParse(raw);
  if (!body.success) return refusal("JSON inválido", 400);

  const { channel = "web", token, endpoint } = body.data;
  if (channel !== "web" && channel !== "fcm") return refusal("Canal inválido", 400);
  const identity = channel === "fcm" ? token : endpoint;
  if (typeof identity !== "string" || identity.length === 0) {
    return refusal(channel === "fcm" ? "Token FCM é obrigatório" : "Endpoint é obrigatório", 400);
  }

  const { data, error } = await createAdminClient()
    .from("push_subscriptions")
    .delete()
    .eq("user_id", userId)
    .eq("channel", channel)
    .eq("endpoint_digest", hashEndpoint(identity))
    .select("id");
  if (error) {
    console.error("[push/unsubscribe] delete failed:", error);
    return refusal("Erro ao remover subscription", 500);
  }
  return NextResponse.json({ ok: true, deleted: Array.isArray(data) ? data.length : 0 });
});
