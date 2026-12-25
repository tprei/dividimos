import type { ReactElement } from "react";
import { IntroCarousel } from "@/account/ui/intro/intro-carousel";
import { Scenery } from "@/shared/ui/scenery/scenery";
import type { RenderedScreen, Screens } from "../screen";

function SignInScreen({ playStory }: { playStory: boolean }): ReactElement {
  return (
    <>
      <Scenery variant="auth" className="-z-10" />
      <div className="intro-vp flex min-h-0 flex-1 flex-col">
        <IntroCarousel playStory={playStory} />
      </div>
    </>
  );
}

function signInScreen(playStory: boolean): RenderedScreen {
  return { path: "/auth", shell: "none", signedOut: true, render: () => <SignInScreen playStory={playStory} /> };
}

export const screens: Screens = {
  filled: signInScreen(false),
  story: signInScreen(true),
  failed: { ...signInScreen(false), search: "error=callback_failed" },
};
