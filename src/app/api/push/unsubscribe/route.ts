import { NextResponse } from "next/server";
import { z } from "zod/mini";
import { createClient } from "@/shared/backend/supabase-server";
import { createAdminClient } from "@/shared/backend/supabase-admin";
import { hashEndpoint } from "@/shared/backend/server-secrets";

const UnsubscribeBodySchema = z.object({
  channel: z.optional(z.unknown()),
  token: z.optional(z.unknown()),
  endpoint: z.optional(z.unknown()),
});

export async function POST(request: Request) {
  const supabase = await createClient();

  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError || !claimsData) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }
  const userId = claimsData.claims.sub;

  let body: z.output<typeof UnsubscribeBodySchema>;
  try {
    const parsed: unknown = await request.json();
    const unsubscribeBody = UnsubscribeBodySchema.safeParse(parsed);
    if (!unsubscribeBody.success) {
      return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
    }
    body = unsubscribeBody.data;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const requestedChannel = body.channel;
  if (
    requestedChannel !== undefined &&
    requestedChannel !== "web" &&
    requestedChannel !== "fcm"
  ) {
    return NextResponse.json({ error: "Canal inválido" }, { status: 400 });
  }
  const channel = requestedChannel === "fcm" ? "fcm" : "web";
  const identity = channel === "fcm" ? body.token : body.endpoint;
  if (typeof identity !== "string" || identity.length === 0) {
    return NextResponse.json(
      { error: channel === "fcm" ? "Token FCM é obrigatório" : "Endpoint é obrigatório" },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("push_subscriptions")
    .delete()
    .eq("user_id", userId)
    .eq("channel", channel)
    .eq("endpoint_digest", hashEndpoint(identity))
    .select("id");

  if (error) {
    console.error("[push/unsubscribe] delete failed:", error);
    return NextResponse.json(
      { error: "Erro ao remover subscription" },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,
    deleted: Array.isArray(data) ? data.length : 0,
  });
}
