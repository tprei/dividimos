"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { scrollToTarget, stepRect, type SpotlightRect } from "./tour-geometry";
import { TOUR_STEPS } from "./tour-steps";

interface TourFlowOptions {
  shouldShow: boolean;
  completeTour: () => void;
}

export interface TourFlow {
  currentStep: number;
  spotlight: SpotlightRect | null;
  showCelebration: boolean;
  handleNext: () => void;
  handleSkip: () => void;
}

export function useTourFlow({ shouldShow, completeTour }: TourFlowOptions): TourFlow {
  const [currentStep, setCurrentStep] = useState(0);
  const [spotlight, setSpotlight] = useState<SpotlightRect | null>(null);
  const [showCelebration, setShowCelebration] = useState(false);

  const recalcTimer = useRef<ReturnType<typeof setTimeout>>(null);

  const handleNext = useCallback(() => {
    if (currentStep < TOUR_STEPS.length - 1) {
      setCurrentStep((s) => s + 1);
    } else {
      setShowCelebration(true);
      setTimeout(() => {
        setShowCelebration(false);
        completeTour();
      }, 2000);
    }
  }, [currentStep, completeTour]);

  const recalcSpotlight = useCallback(() => {
    if (!shouldShow || showCelebration) return;
    const rect = stepRect(currentStep);
    if (rect) setSpotlight(rect);
  }, [shouldShow, currentStep, showCelebration]);

  const resolveStep = useCallback(() => {
    if (!shouldShow || showCelebration) return;
    const rect = stepRect(currentStep);
    if (rect) {
      setSpotlight(rect);
      return;
    }
    if (currentStep < TOUR_STEPS.length - 1) {
      handleNext();
    } else {
      completeTour();
    }
  }, [shouldShow, currentStep, showCelebration, handleNext, completeTour]);

  useLayoutEffect(() => {
    if (!shouldShow || showCelebration) return;
    const step = TOUR_STEPS[currentStep];
    if (!step) return;

    scrollToTarget(step.target);

    clearTimeout(recalcTimer.current ?? undefined);
    recalcTimer.current = setTimeout(resolveStep, 350);

    return () => {
      clearTimeout(recalcTimer.current ?? undefined);
    };
  }, [shouldShow, currentStep, resolveStep, showCelebration]);

  useEffect(() => {
    if (!shouldShow) return;
    const handler = () => recalcSpotlight();
    window.addEventListener("resize", handler);
    window.addEventListener("scroll", handler, { passive: true });
    return () => {
      window.removeEventListener("resize", handler);
      window.removeEventListener("scroll", handler);
    };
  }, [shouldShow, recalcSpotlight]);

  const handleSkip = useCallback(() => {
    completeTour();
  }, [completeTour]);

  return { currentStep, spotlight, showCelebration, handleNext, handleSkip };
}
