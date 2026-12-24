import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { resolveAuthProfile } from "@/account/server/signed-in-profile";
import { safeRedirect } from "@/shared/kernel/safe-redirect";
import { createClient } from "@/shared/backend/supabase-server";
import { AccountLoadError } from "@/account/ui/sign-in/account-load-error";

type ContinueSearchParams = Promise<{ next?: string | string[] }>;

function authRedirect(destination: string): never {
  redirect(`/auth?next=${encodeURIComponent(destination)}`);
}

function retryPage(destination: string) {
  return <AccountLoadError retryUrl={`/auth/continue?next=${encodeURIComponent(destination)}`} />;
}

export default async function ContinuePage({
  searchParams,
}: {
  searchParams: ContinueSearchParams;
}) {
  const { next } = await searchParams;
  const destination = safeRedirect(typeof next === "string" ? next : undefined);

  let supabase;
  try {
    supabase = await createClient();
  } catch {
    return retryPage(destination);
  }

  let userResult;
  try {
    userResult = await supabase.auth.getUser();
  } catch (error) {
    if (isAuthSessionMissingError(error)) authRedirect(destination);
    return retryPage(destination);
  }
  if (userResult.error != null) {
    if (isAuthSessionMissingError(userResult.error)) authRedirect(destination);
    return retryPage(destination);
  }
  if (userResult.data.user == null) authRedirect(destination);

  const profile = await resolveAuthProfile();
  if (profile.kind === "unauthenticated") authRedirect(destination);
  if (profile.kind === "account_deleted") redirect(destination);
  if (profile.kind !== "ok") return retryPage(destination);
  if (profile.me.id !== userResult.data.user.id) return retryPage(destination);

  if (profile.me.onboarded) redirect(destination);
  redirect(`/auth/onboard?next=${encodeURIComponent(destination)}`);
}
