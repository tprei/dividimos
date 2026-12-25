import { NextResponse } from "next/server";
import * as z from "zod/mini";
import { refusal } from "@/shared/backend/api-route";
import { createAdminClient } from "@/shared/backend/supabase-admin";
import { createClient } from "@/shared/backend/supabase-server";
import { WireString } from "@/shared/kernel/wire";

type Admin = ReturnType<typeof createAdminClient>;

const BodySchema = z.catch(
  z.object({ email: z.optional(WireString), name: z.optional(WireString), handle: z.optional(WireString) }),
  {},
);

/** A step of the sign-in that failed, with the message the caller may see. */
class DevLoginError extends Error {}

async function findOrCreateUser(admin: Admin, email: string, name: string | undefined): Promise<string> {
  const { data: existing } = await admin.from("users").select("id").eq("email", email).maybeSingle();
  if (existing) return existing.id;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { full_name: name ?? "" },
  });
  if (error || !data.user) throw new DevLoginError("Failed to create dev user", { cause: error });
  return data.user.id;
}

/** Signs in through a magic link the server creates and opens itself, which sets the session cookies. */
async function signIn(admin: Admin, email: string) {
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data) throw new DevLoginError("Failed to generate session", { cause: error });
  const link = new URL(data.properties.action_link).searchParams;
  const tokenHash = link.get("token_hash") ?? link.get("token");
  if (!tokenHash) throw new DevLoginError("Failed to generate session: token missing");

  const supabase = await createClient();
  const { error: verifyError } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
  if (verifyError) throw new DevLoginError("Failed to authenticate dev user", { cause: verifyError });
  return supabase;
}

async function saveProfile(admin: Admin, userId: string, email: string, name?: string, handle?: string): Promise<void> {
  const { data: existing } = await admin.from("users").select("id, onboarded").eq("id", userId).single();
  const { error } = existing
    ? await admin
        .from("users")
        .update({ ...(name ? { name } : {}), ...(handle ? { handle } : {}), onboarded: true })
        .eq("id", userId)
    : await admin
        .from("users")
        .insert({ id: userId, email, name: name || "", handle: handle || userId.slice(0, 8), onboarded: true });
  if (error) throw new DevLoginError("Failed to set up dev user profile", { cause: error });
}

/**
 * Signs a test user in with one request, so agents and end-to-end tests skip
 * the sign-in screen. Creates the user when the email is new.
 *
 * It answers only in development and test, when DEV_LOGIN_SECRET is set and
 * sent in the x-dev-login-secret header, and only for @test.dividimos.local
 * emails.
 */
export async function POST(request: Request): Promise<Response> {
  const environment = process.env.NODE_ENV;
  const secret = process.env.DEV_LOGIN_SECRET;
  if ((environment !== "development" && environment !== "test") || !secret) return refusal("not_available", 404);
  if (request.headers.get("x-dev-login-secret") !== secret) return refusal("unauthorized", 401);

  const body = BodySchema.parse(await request.json().catch(() => ({})));
  const email = (body.email ?? "").toLowerCase().trim();
  if (!email) return refusal("Provide 'email'", 400);
  if (!email.endsWith("@test.dividimos.local")) {
    return refusal("Only @test.dividimos.local emails are allowed", 400);
  }

  try {
    const admin = createAdminClient();
    const userId = await findOrCreateUser(admin, email, body.name);
    const supabase = await signIn(admin, email);
    if (body.name || body.handle) await saveProfile(admin, userId, email, body.name, body.handle);
    const { data: profile } = await supabase.from("users").select("onboarded").eq("id", userId).single();
    return NextResponse.json({ success: true, userId, redirect: profile?.onboarded ? "/app" : "/auth/onboard" });
  } catch (error) {
    console.error("[dev/login] failed:", error);
    return refusal(error instanceof DevLoginError ? error.message : "Failed to authenticate dev user", 500);
  }
}
