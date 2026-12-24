"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { attachAuthListener } from "@/account/application/sign-in-listener";
import type { OnboardingInput, OnboardingSubmit } from "@/account/domain/onboarding";
import { CurrentAccount } from "@/account/ui/onboarding/current-account";
import { OnboardPixStep } from "@/account/ui/onboarding/onboard-pix-step";
import { OnboardProfileStep } from "@/account/ui/onboarding/onboard-profile-step";
import { useOnboardProfile } from "@/account/ui/onboarding/use-onboard-profile";
import { isValidHandle } from "@/people/domain/handle";
import type { Me } from "@/people/domain/person";
import { pixKeyFromInput } from "@/settlements/domain/pix-key-input";
import { usePixKeyDraft } from "@/settlements/ui/pix-key/use-pix-key-draft";
import { haptics } from "@/shared/device/haptics";
import { useAppViewport } from "@/shared/device/use-app-viewport";
import { useTextScale } from "@/shared/device/use-text-scale";
import { Logo } from "@/shared/ui/logo";
import { useAppStore } from "@/store/app-store";

type OnboardingFormProps = {
  me: Me;
  submit: OnboardingSubmit;
  next: string;
};

type OnboardStep = "profile" | "pix";

const STEPS: OnboardStep[] = ["profile", "pix"];

const STEP_MOTION = {
  initial: { opacity: 0, x: 20 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -20 },
  transition: { duration: 0.3 },
};

export function OnboardForm({ me, submit, next }: OnboardingFormProps) {
  useAppViewport();
  useTextScale();
  const router = useRouter();
  const leaveToAuth = useCallback(
    () => router.replace(`/auth?next=${encodeURIComponent(next)}`),
    [router, next],
  );

  useEffect(() => {
    // This route has no AppShell, so it owns the listener that resets the
    // local stores when the session ends (here or in another tab).
    void useAppStore.persist.rehydrate();
    return attachAuthListener(leaveToAuth, () => {
      // The form reads `me` from the server render, not the store, so a
      // failed background bootstrap has nothing to show on this screen.
    });
  }, [leaveToAuth]);

  const [step, setStep] = useState<OnboardStep>("profile");
  const profile = useOnboardProfile(me, step === "profile");
  const pix = usePixKeyDraft();
  const [isSubmitting, startSubmit] = useTransition();
  const [isSkipping, startSkip] = useTransition();
  const { name, handle } = profile;

  function goToPix() {
    if (!name.trim()) return;
    if (!isValidHandle(handle)) {
      profile.setHandleError(
        "Handle deve ter entre 3 e 30 caracteres, apenas letras minúsculas, números e sublinhados.",
      );
      return;
    }
    if (!profile.canUseHandle) return;
    haptics.selectionChanged();
    setStep("pix");
  }

  function save(pixKey: OnboardingInput["pix"]) {
    const start = pixKey === null ? startSkip : startSubmit;
    start(async () => {
      const result = await submit({ handle, name: name.trim(), pix: pixKey });
      if (result === undefined) {
        router.replace(next);
      } else if (result.error.includes("Handle") || (pixKey === null && result.error.includes("Nome"))) {
        setStep("profile");
        profile.setHandleError(result.error);
      } else {
        pix.setError(result.error);
      }
    });
  }

  return (
    <main className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-6 pt-8 pb-10">
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <Logo size="md" animated />
        </motion.div>

        <div className="mt-10 flex-1">
          <AnimatePresence mode="wait">
            {step === "profile" && (
              <motion.div key="profile" {...STEP_MOTION}>
                <OnboardProfileStep profile={profile} onContinue={goToPix} />
                <CurrentAccount me={me} onLeft={leaveToAuth} />
              </motion.div>
            )}

            {step === "pix" && (
              <motion.div key="pix" {...STEP_MOTION}>
                <OnboardPixStep
                  pix={pix}
                  email={me.email}
                  isSubmitting={isSubmitting}
                  isSkipping={isSkipping}
                  onBack={() => setStep("profile")}
                  onSubmit={() => save({ v: 1, type: pix.type, key: pixKeyFromInput(pix.type, pix.input) })}
                  onSkip={() => save(null)}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div aria-hidden="true" className="mt-8 flex justify-center gap-2">
          {STEPS.map((s) => (
            <motion.div
              key={s}
              animate={{
                width: s === step ? 24 : 8,
                backgroundColor:
                  s === step
                    ? "var(--onboard-step-fill)"
                    : "var(--onboard-step-track-fill)",
              }}
              transition={{ type: "spring", stiffness: 300, damping: 25 }}
              className="h-2 rounded-full"
            />
          ))}
        </div>
      </div>
    </main>
  );
}
