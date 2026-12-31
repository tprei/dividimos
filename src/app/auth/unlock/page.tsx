import { requireAuthUser } from "@/account/server/require-auth-user";
import { safeRedirect } from "@/shared/kernel/safe-redirect";
import { AccountLoadError } from "@/account/ui/sign-in/account-load-error";
import { UnlockPageClient } from "@/account/ui/sign-in/unlock-page-client";

type UnlockSearchParams = Promise<{ next?: string | string[] }>;

function retryPage(destination: string) {
  return <AccountLoadError retryUrl={`/auth/unlock?next=${encodeURIComponent(destination)}`} />;
}

export default async function UnlockPage({ searchParams }: { searchParams: UnlockSearchParams }) {
  const { next } = await searchParams;
  const destination = safeRedirect(typeof next === "string" ? next : undefined);

  const user = await requireAuthUser(destination);
  if (user === "retry") return retryPage(destination);

  return <UnlockPageClient key={user.id} userId={user.id} next={destination} />;
}
