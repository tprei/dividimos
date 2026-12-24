import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { safeRedirect } from "@/shared/kernel/safe-redirect";
import { createClient } from "@/shared/backend/supabase-server";
import { AccountLoadError } from "@/account/ui/sign-in/account-load-error";
import { UnlockPageClient } from "@/account/ui/sign-in/unlock-page-client";

type UnlockSearchParams = Promise<{ next?: string | string[] }>;

function authRedirect(destination: string): never {
  redirect(`/auth?next=${encodeURIComponent(destination)}`);
}

function retryPage(destination: string) {
  return <AccountLoadError retryUrl={`/auth/unlock?next=${encodeURIComponent(destination)}`} />;
}

export default async function UnlockPage({
  searchParams,
}: {
  searchParams: UnlockSearchParams;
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

  return <UnlockPageClient key={userResult.data.user.id} userId={userResult.data.user.id} next={destination} />;
}
