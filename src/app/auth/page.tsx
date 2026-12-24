import { cookies } from "next/headers";
import { Suspense } from "react";
import { IntroCarousel } from "@/account/ui/intro/intro-carousel";
import { Scenery } from "@/shared/ui/scenery/scenery";
import { INTRO_SEEN_COOKIE, shouldPlayIntro } from "@/account/domain/intro-visit";

type AuthSearchParams = Promise<{ next?: string | string[]; error?: string | string[] }>;

/** Same answer as `URLSearchParams.get`, which is what the sign-in panel reads on the client. */
function firstParam(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first ?? null;
}

export default async function AuthPage({ searchParams }: { searchParams: AuthSearchParams }) {
  const [{ next, error }, cookieStore] = await Promise.all([searchParams, cookies()]);
  const playStory = shouldPlayIntro({
    seen: cookieStore.has(INTRO_SEEN_COOKIE),
    next: firstParam(next),
    error: firstParam(error),
  });

  return (
    <Suspense>
      <Scenery variant="auth" className="-z-10" />
      <div className="intro-vp flex min-h-0 flex-1 flex-col">
        <IntroCarousel playStory={playStory} />
      </div>
    </Suspense>
  );
}
