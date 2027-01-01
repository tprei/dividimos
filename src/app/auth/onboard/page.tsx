import { redirect } from "next/navigation";
import { Scenery } from "@/shared/ui/scenery/scenery";
import { redirectToSignIn, requireAuthUser } from "@/account/server/require-auth-user";
import { resolveAuthProfile } from "@/account/server/signed-in-profile";
import { safeRedirect } from "@/shared/kernel/safe-redirect";
import { OnboardVaultForm } from "@/account/ui/onboarding/onboard-form-vault";
import { AccountLoadError } from "@/account/ui/sign-in/account-load-error";

type OnboardSearchParams = Promise<{ next?: string | string[] }>;

function retryPage(destination: string) {
  return <AccountLoadError retryUrl={`/auth/onboard?next=${encodeURIComponent(destination)}`} />;
}

export default async function OnboardPage({ searchParams }: { searchParams: OnboardSearchParams }) {
  const { next } = await searchParams;
  const destination = safeRedirect(typeof next === "string" ? next : undefined);

  const user = await requireAuthUser(destination);
  if (user === "retry") return retryPage(destination);

  const profile = await resolveAuthProfile();
  if (profile.kind === "unauthenticated") redirectToSignIn(destination);
  if (profile.kind === "account_deleted") redirect(destination);
  if (profile.kind !== "ok") return retryPage(destination);
  const me = profile.me;
  if (me.id !== user.id) return retryPage(destination);
  if (me.onboarded) redirect(destination);

  return (
    <>
      <Scenery className="-z-10" />
      <OnboardVaultForm me={me} next={destination} />
    </>
  );
}
