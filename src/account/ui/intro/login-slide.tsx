"use client";

import { useState } from "react";
import { AuthPanel } from "@/account/ui/sign-in/auth-panel";
import { BRAND } from "@/shared/kernel/brand";
import { cn } from "@/shared/ui/cn";
import { LoginBrand } from "./login-brand";
import type { IntroSceneStage } from "./scene-stage";

interface LoginSlideProps {
  stage: IntroSceneStage;
}

export function LoginSlide({ stage }: LoginSlideProps) {
  const [intro] = useState(() => stage === "play");

  return (
    <div className="flex h-full w-full flex-col items-center justify-center-safe overflow-y-auto overscroll-none px-5.5 pt-3 pb-2 touch-pan-y touch-pinch-zoom intro-narrow:px-4 intro-landscape:flex-row intro-landscape:flex-wrap intro-landscape:content-center-safe intro-landscape:justify-center intro-landscape:gap-x-7 lg:px-12 lg:py-8">
      <div className="flex flex-col items-center">
        <LoginBrand awake={stage === "play"} />
        <p className="text-body-compact font-semibold text-foreground">{BRAND.tagline}</p>
      </div>
      <AuthPanel className={cn(intro && "intro-enter-up intro-login-delay")} />
    </div>
  );
}
