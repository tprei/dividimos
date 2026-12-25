import type { ReactElement } from "react";
import { IntroBeach } from "@/account/ui/intro/intro-beach";
import { IntroCarousel } from "@/account/ui/intro/intro-carousel";
import type { RenderedScreen, Screens } from "../screen";

function SignInScreen({ playStory }: { playStory: boolean }): ReactElement {
  return (
    <>
      <IntroBeach />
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
