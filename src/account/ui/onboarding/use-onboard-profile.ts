"use client";

import { useState } from "react";
import { onboardingNameFallback } from "@/account/infrastructure/pending-sign-in-name";
import { usePendingSignInName } from "@/account/ui/onboarding/use-pending-sign-in-name";
import { useHandleAvailability } from "@/account/ui/profile/use-handle-availability";
import { nameToHandle } from "@/people/domain/handle";
import type { Me } from "@/people/domain/person";

/** The name and handle fields. The handle follows the name until the person edits it. */
export function useOnboardProfile(me: Me, active: boolean) {
  const pendingName = usePendingSignInName(me.id);
  const [editedName, setEditedName] = useState<string | null>(null);
  const [handle, setHandle] = useState(me.handle);
  const [handleTouched, setHandleTouched] = useState(false);
  const [handleError, setHandleError] = useState("");
  const { availability } = useHandleAvailability({ handle, ownHandle: me.handle, meId: me.id, active });

  return {
    name: editedName ?? pendingName ?? onboardingNameFallback(me),
    handle,
    handleError,
    setHandleError,
    availability,
    /** A failed check does not block: the server refuses a taken handle anyway. */
    canUseHandle: availability === "available" || availability === "failed",
    changeName(value: string) {
      setEditedName(value);
      if (handleTouched) return;
      setHandle(nameToHandle(value));
    },
    changeHandle(value: string) {
      setHandle(value.toLowerCase().replace(/[^a-z0-9_]/g, ""));
      setHandleTouched(true);
      setHandleError("");
    },
  };
}

export type OnboardProfile = ReturnType<typeof useOnboardProfile>;
