"use client";

import { useCallback, useEffect, useState } from "react";
import { hasFinishedTour, rememberTourFinished } from "@/account/infrastructure/onboarding-tour-storage";
import { useMounted } from "@/shared/device/use-client-only";
import { useDialogOpen } from "./use-dialog-open";

interface TourChance {
  userId: string | undefined;
  ready: boolean;
  clear: boolean;
}

/**
 * Whether this account gets the tour now. It counts as seen from the moment it
 * appears, and going somewhere else ends it, so it never comes back. Once it is
 * on, a refresh in the background does not take it away.
 */
export function useOnboardingTour({ userId, ready, clear }: TourChance) {
  // Read again when the account changes, and only once mounted, so the server
  // render and the first client render agree.
  const mounted = useMounted();
  const [due, setDue] = useState(false);
  const [started, setStarted] = useState(false);
  const [trackedUserId, setTrackedUserId] = useState<string | undefined | null>(null);
  if (mounted && userId !== trackedUserId) {
    setTrackedUserId(userId);
    setStarted(false);
    setDue(userId !== undefined && !hasFinishedTour(userId));
  }

  const dialogOpen = useDialogOpen(due);
  const free = clear && !dialogOpen;
  const showing = mounted && due && free && (ready || started);
  if (showing && !started) setStarted(true);
  if (started && due && !free) setDue(false);

  useEffect(() => {
    if (showing && userId !== undefined) rememberTourFinished(userId);
  }, [showing, userId]);

  const endTour = useCallback(() => setDue(false), []);

  return { showing, endTour };
}
