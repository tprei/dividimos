"use client";

import { useReducedMotion } from "framer-motion";
import { useOnboardingTour } from "@/account/ui/onboarding/use-onboarding-tour";
import { useMounted } from "@/shared/device/use-client-only";
import { SpotlightDialog } from "@/shared/ui/spotlight-dialog";
import { TourCelebration } from "./tour-celebration";
import { TourMask } from "./tour-mask";
import { TOUR_STEPS } from "./tour-steps";
import { TourTooltip } from "./tour-tooltip";
import { useTourFlow } from "./use-tour-flow";

export function OnboardingTour({ userId }: { userId: string | undefined }) {
  const { shouldShow, completeTour } = useOnboardingTour(userId);
  const mounted = useMounted();
  const reducedMotion = useReducedMotion();
  const { currentStep, spotlight, showCelebration, handleNext, handleSkip } = useTourFlow({ shouldShow, completeTour });

  if (!mounted || !shouldShow) return null;

  const step = TOUR_STEPS[currentStep];

  const anchorTop = spotlight
    ? step.placement === "bottom" ? spotlight.top + spotlight.height + 12 : spotlight.top - 200
    : 16;
  const tooltipTop = `clamp(16px, ${anchorTop}px, calc(var(--app-viewport-height, 100dvh) - 200px))`;

  return (
    <SpotlightDialog
      open
      onDismiss={handleSkip}
      labelId="tour-title"
      descriptionId="tour-description"
      celebration={showCelebration}
      mask={<TourMask spotlight={spotlight} showCelebration={showCelebration} onNext={handleNext} />}
    >
      {showCelebration ? (
        <TourCelebration reducedMotion={reducedMotion} />
      ) : spotlight && step ? (
        <TourTooltip
          step={step}
          currentStep={currentStep}
          tooltipTop={tooltipTop}
          reducedMotion={reducedMotion}
          onNext={handleNext}
          onSkip={handleSkip}
        />
      ) : null}
    </SpotlightDialog>
  );
}
