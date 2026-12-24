"use client";

import { useEffect, useState } from "react";
import { onboardingNameFallback } from "@/account/infrastructure/pending-sign-in-name";
import { usePendingSignInName } from "@/account/ui/onboarding/use-pending-sign-in-name";
import { findPersonByHandle } from "@/groups/application/find-person";
import { isValidHandle, nameToHandle } from "@/people/domain/handle";
import type { Me } from "@/people/domain/person";

export type HandleAvailability = "checking" | "available" | "taken" | "failed";

/** The name and handle fields. The handle follows the name until the person edits it. */
export function useOnboardProfile(me: Me, active: boolean) {
  const pendingName = usePendingSignInName(me.id);
  const [editedName, setEditedName] = useState<string | null>(null);
  const [handle, setHandle] = useState(me.handle);
  const [handleTouched, setHandleTouched] = useState(false);
  const [handleError, setHandleError] = useState("");
  const [check, setCheck] = useState<{ handle: string; status: HandleAvailability } | null>(null);

  let availability: HandleAvailability = "checking";
  if (handle === me.handle) availability = "available";
  else if (check?.handle === handle) availability = check.status;

  useEffect(() => {
    if (!active || !isValidHandle(handle) || handle === me.handle) return;
    const controller = new AbortController();
    const settle = (status: HandleAvailability) => {
      if (!controller.signal.aborted) setCheck({ handle, status });
    };
    const timer = setTimeout(() => {
      findPersonByHandle(handle, controller.signal).then(
        (person) => settle(person && person.id !== me.id ? "taken" : "available"),
        () => settle("failed"),
      );
    }, 500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, handle, me.handle, me.id]);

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
      setCheck(null);
    },
    changeHandle(value: string) {
      setHandle(value.toLowerCase().replace(/[^a-z0-9_]/g, ""));
      setHandleTouched(true);
      setHandleError("");
      setCheck(null);
    },
  };
}

export type OnboardProfile = ReturnType<typeof useOnboardProfile>;
