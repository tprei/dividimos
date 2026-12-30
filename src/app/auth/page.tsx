import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { IntroCarousel } from "@/account/ui/intro/intro-carousel";
import { IntroBeach } from "@/account/ui/intro/intro-beach";
import { TablePreload } from "@/account/ui/intro/table-preload";
import { INTRO_SEEN_COOKIE, shouldPlayIntro } from "@/account/domain/intro-visit";

// A link into the app, such as a shared bill, lands here for whoever is signed out, so this is its card too.
export const metadata: Metadata = {
  title: { absolute: "Dividimos: racha a conta e paga no Pix" },
};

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
      {playStory && <TablePreload />}
      <IntroBeach />
      <div className="intro-vp flex min-h-0 flex-1 flex-col">
        <IntroCarousel playStory={playStory} />
      </div>
    </Suspense>
  );
}
