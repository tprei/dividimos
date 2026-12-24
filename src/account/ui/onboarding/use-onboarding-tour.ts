"use client";

import { useCallback, useState } from "react";
import { hasFinishedTour, rememberTourFinished } from "@/account/infrastructure/onboarding-tour-storage";
import { useMounted } from "@/shared/device/use-client-only";

export function useOnboardingTour(userId: string | undefined) {
  // Read again when the account changes, and only once mounted, so the server
  // render and the first client render agree.
  const mounted = useMounted();
  const [shouldShow, setShouldShow] = useState(false);
  const [trackedUserId, setTrackedUserId] = useState<string | undefined | null>(null);
  if (mounted && userId !== trackedUserId) {
    setTrackedUserId(userId);
    setShouldShow(userId !== undefined && !hasFinishedTour(userId));
  }

  const completeTour = useCallback(() => {
    if (!userId) return;
    rememberTourFinished(userId);
    setShouldShow(false);
  }, [userId]);

  return { shouldShow: mounted && shouldShow, completeTour };
}
