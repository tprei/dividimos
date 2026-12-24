import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { Scenery } from "@/shared/ui/scenery/scenery";
import { resolveAuthProfile } from "@/account/server/signed-in-profile";
import { safeRedirect } from "@/shared/kernel/safe-redirect";
import { createClient } from "@/shared/backend/supabase-server";
import { OnboardVaultForm } from "@/account/ui/onboarding/onboard-form-vault";
import { buttonVariants } from "@/shared/ui/button-variants";

type OnboardSearchParams = Promise<{ next?: string | string[] }>;

function authRedirect(destination: string): never {
  redirect(`/auth?next=${encodeURIComponent(destination)}`);
}

function retryPage(destination: string) {
  const retryUrl = `/auth/onboard?next=${encodeURIComponent(destination)}`;
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-6">
      <section className="w-full max-w-md space-y-4 rounded-2xl border bg-card p-6 text-center">
        <h1 className="text-xl font-semibold">Não conseguimos carregar sua conta</h1>
        <p className="text-sm text-muted-foreground">
          Tente novamente para continuar seu cadastro.
        </p>
        <a className={buttonVariants()} href={retryUrl}>
          Tentar novamente
        </a>
      </section>
    </main>
  );
}

export default async function OnboardPage({
  searchParams,
}: {
  searchParams: OnboardSearchParams;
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
  const me = profile.me;
  if (me.id !== userResult.data.user.id) return retryPage(destination);
  if (me.onboarded) redirect(destination);

  return (
    <>
      <Scenery variant="onboard" className="-z-10" />
      <OnboardVaultForm me={me} next={destination} />
    </>
  );
}
