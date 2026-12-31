import { redirect } from "next/navigation";
import { redirectToSignIn, requireAuthUser } from "@/account/server/require-auth-user";
import { resolveAuthProfile } from "@/account/server/signed-in-profile";
import { safeRedirect } from "@/shared/kernel/safe-redirect";
import { AccountLoadError } from "@/account/ui/sign-in/account-load-error";

type ContinueSearchParams = Promise<{ next?: string | string[] }>;

function retryPage(destination: string) {
  return <AccountLoadError retryUrl={`/auth/continue?next=${encodeURIComponent(destination)}`} />;
}

export default async function ContinuePage({ searchParams }: { searchParams: ContinueSearchParams }) {
  const { next } = await searchParams;
  const destination = safeRedirect(typeof next === "string" ? next : undefined);

  const user = await requireAuthUser(destination);
  if (user === "retry") return retryPage(destination);

  const profile = await resolveAuthProfile();
  if (profile.kind === "unauthenticated") redirectToSignIn(destination);
  if (profile.kind === "account_deleted") redirect(destination);
  if (profile.kind !== "ok") return retryPage(destination);
  if (profile.me.id !== user.id) return retryPage(destination);

  if (profile.me.onboarded) redirect(destination);
  redirect(`/auth/onboard?next=${encodeURIComponent(destination)}`);
}
