"use client";

import { useEffect, useRef } from "react";
import { rememberHoldHintSeen } from "@/account/infrastructure/onboarding-tour-storage";
import { useOnboardingTour } from "@/account/ui/onboarding/use-onboarding-tour";
import { SpotlightDialog } from "@/shared/ui/spotlight-dialog";
import { TourMask } from "./tour-mask";
import { TourTooltip } from "./tour-tooltip";
import { useTourFlow } from "./use-tour-flow";

export interface OnboardingTourProps {
  userId: string | undefined;
  /** What the tour points at is loaded. */
  ready: boolean;
  /** The person is on Início with nothing to answer first. */
  clear: boolean;
}

export function OnboardingTour({ userId, ready, clear }: OnboardingTourProps) {
  const { showing, endTour } = useOnboardingTour({ userId, ready, clear });
  const { step, last, spotlight, next } = useTourFlow({ showing, onEnd: endTour });
  const nextRef = useRef<HTMLButtonElement>(null);
  const teachesHold = showing && last && spotlight !== null;

  useEffect(() => {
    if (teachesHold && userId !== undefined) rememberHoldHintSeen(userId);
  }, [teachesHold, userId]);

  if (!showing || spotlight === null) return null;

  return (
    <SpotlightDialog
      open
      onDismiss={endTour}
      labelId="tour-title"
      descriptionId="tour-description"
      initialFocus={nextRef}
      mask={<TourMask spotlight={spotlight} onNext={next} />}
    >
      <TourTooltip nextRef={nextRef} step={step} last={last} spotlight={spotlight} onNext={next} onSkip={endTour} />
    </SpotlightDialog>
  );
}
