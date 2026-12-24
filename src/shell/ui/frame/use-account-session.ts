"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { currentSessionUserId } from "@/account/application/sign-in-listener";
import { currentSession, onSessionChange, type Session } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";
import { useAppListeners } from "./use-app-listeners";

const SESSION_CAPTURE_DEADLINE_MS = 15_000;

export type AccountSignIn = { session: Session; userId: string | null };

export function useAccountSession({
  routeOnUnauthenticated,
  reportBootstrapError,
}: {
  routeOnUnauthenticated: () => string;
  reportBootstrapError: (err: unknown) => void;
}) {
  const hydrated = useAppStore((s) => s.hydrated);
  const [lastSignIn, setLastSignIn] = useState<AccountSignIn | null>(null);
  const [captureRound, setCaptureRound] = useState(0);
  // Subscribing re-renders on every new session, so no screen keeps speaking
  // for the previous account while the next read is pending.
  const liveSession = useSyncExternalStore(onSessionChange, currentSession, currentSession);

  // Who is signed in, read once per session. A persisted
  // `me` alone proves nothing: it may belong to a previous account, so every
  // use of cached data waits for this read.
  const signIn = lastSignIn !== null && lastSignIn.session === liveSession
    ? lastSignIn
    : null;

  useAppListeners({ routeOnUnauthenticated, reportBootstrapError });

  // Startup session authority: the SDK session decides whose cached data
  // this device may show. One read per epoch (initialization and every
  // generation advance); a read that resolves late never overwrites a newer
  // epoch's.
  useEffect(() => {
    if (!hydrated) return;
    let current = true;
    let epoch = 0;
    let deadline: number | undefined;
    const settle = (mine: number, session: Session, userId: string | null) => {
      if (!current || mine !== epoch) return;
      window.clearTimeout(deadline);
      const store = useAppStore.getState();
      if (store.bootstrapErrorCode === "session_unavailable") store.setBootstrapLoading();
      setLastSignIn({ session, userId });
    };
    const capture = () => {
      const session = currentSession();
      const mine = ++epoch;
      window.clearTimeout(deadline);
      deadline = window.setTimeout(() => {
        if (!current || mine !== epoch) return;
        const store = useAppStore.getState();
        if (store.bootstrapErrorCode !== "account_deleted") store.setBootstrapError("session_unavailable");
      }, SESSION_CAPTURE_DEADLINE_MS);
      void currentSessionUserId().then(
        (userId) => settle(mine, session, userId),
        () => settle(mine, session, null),
      );
    };
    capture();
    const stopGenerationWatch = onSessionChange(capture);
    return () => {
      current = false;
      window.clearTimeout(deadline);
      stopGenerationWatch();
    };
  }, [hydrated, captureRound]);

  const recaptureSession = useCallback(() => setCaptureRound((round) => round + 1), []);

  return { signIn, recaptureSession };
}
