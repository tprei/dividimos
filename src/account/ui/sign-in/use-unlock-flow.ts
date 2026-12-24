"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { UnlockScreenState } from "@/keys/ui/unlock/unlock-accounts-screen";
import { LOADING, startUnlockFlow, type UnlockActions } from "@/account/ui/sign-in/unlock-flow";
import { safeRedirect } from "@/shared/kernel/safe-redirect";

interface UnlockFlowHookOptions {
  userId: string;
  next: string;
}

export function useUnlockFlow({ userId, next }: UnlockFlowHookOptions) {
  const router = useRouter();
  const [state, setState] = useState<UnlockScreenState>(LOADING);
  const [hasOtherDevice, setHasOtherDevice] = useState(false);
  const [hasPasskeyBackup, setHasPasskeyBackup] = useState(false);
  const actions = useRef<UnlockActions | null>(null);
  const destination = safeRedirect(next);

  useEffect(
    () =>
      startUnlockFlow({
        userId,
        destination,
        router,
        setState,
        setHasOtherDevice,
        setHasPasskeyBackup,
        actions,
      }),
    [destination, router, userId],
  );

  return { state, hasOtherDevice, hasPasskeyBackup, actions };
}
