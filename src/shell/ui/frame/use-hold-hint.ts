"use client";

import { useCallback, useEffect, useState } from "react";
import {
  hasFinishedTour,
  hasSeenHoldHint,
  rememberHoldHintSeen,
} from "@/account/infrastructure/onboarding-tour-storage";
import { useDialogOpen } from "@/account/ui/onboarding/use-dialog-open";
import { useMounted } from "@/shared/device/use-client-only";

export interface HoldHint {
  showing: boolean;
  onHeld: () => void;
}

interface HoldHintChance {
  userId: string | null;
  ready: boolean;
  clear: boolean;
}

export function useHoldHint({ userId, ready, clear }: HoldHintChance): HoldHint {
  const mounted = useMounted();
  const [due, setDue] = useState(false);
  const [started, setStarted] = useState(false);
  const [held, setHeld] = useState(false);
  const [trackedUserId, setTrackedUserId] = useState<string | null>(null);
  if (mounted && userId !== trackedUserId) {
    setTrackedUserId(userId);
    setStarted(false);
    setDue(userId !== null && !held && hasFinishedTour(userId) && !hasSeenHoldHint(userId));
    if (userId === null) setHeld(false);
  }

  const dialogOpen = useDialogOpen(due);
  const free = clear && !dialogOpen;
  const showing = mounted && due && free && (ready || started);
  if (showing && !started) {
    if (userId !== null && hasSeenHoldHint(userId)) setDue(false);
    else setStarted(true);
  }
  if (started && due && !free) setDue(false);

  useEffect(() => {
    if (!showing || userId === null) return;
    rememberHoldHintSeen(userId);
    const end = () => setDue(false);
    window.addEventListener("click", end, true);
    return () => window.removeEventListener("click", end, true);
  }, [showing, userId]);

  useEffect(() => {
    if (held && userId !== null) rememberHoldHintSeen(userId);
  }, [held, userId]);

  const onHeld = useCallback(() => {
    setHeld(true);
    setDue(false);
  }, []);

  return { showing, onHeld };
}
