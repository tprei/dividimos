"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type {
  PushAttempt,
  PushPermission,
  PushStateWriter,
} from "@/notifications/application/push-state";
import { currentSession } from "@/shared/backend/session";
import type { PushFailure } from "@/shared/kernel/push-failure";
import { useAppStore } from "@/store/app-store";

interface PushState {
  permission: PushPermission;
  isSubscribed: boolean;
  isLoading: boolean;
  isInitializing: boolean;
  error: PushFailure | null;
  accountId: string | null;
  beginAttempt: () => PushAttempt;
  writer: PushStateWriter;
}

export function usePushState(): PushState {
  const [permission, setPermission] = useState<PushPermission>("default");
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isInitializing, setIsInitializing] = useState(true);
  const [error, setError] = useState<PushFailure | null>(null);
  const accountId = useAppStore((s) => s.me?.id ?? null);

  const attemptRef = useRef(0);
  const beginAttempt = useCallback((): PushAttempt => {
    const attempt = {
      id: attemptRef.current + 1,
      accountId,
      session: currentSession(),
    };
    attemptRef.current = attempt.id;
    return attempt;
  }, [accountId]);
  const isCurrent = useCallback(
    (attempt: PushAttempt): boolean =>
      attempt.id === attemptRef.current &&
      attempt.session.isCurrent() &&
      (useAppStore.getState().me?.id ?? null) === accountId,
    [accountId],
  );
  const writer = useMemo<PushStateWriter>(
    () => ({
      isCurrent,
      setPermission,
      setIsSubscribed,
      setIsLoading,
      setIsInitializing,
      setError,
    }),
    [isCurrent],
  );

  return {
    permission,
    isSubscribed,
    isLoading,
    isInitializing,
    error,
    accountId,
    beginAttempt,
    writer,
  };
}
