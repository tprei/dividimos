"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  isAppleSignInAvailable,
  isNativeGoogleSignInAvailable,
  prepareGoogleSignIn,
} from "@/account/infrastructure/native-sign-in";
import { useInviteScanner } from "@/account/ui/sign-in/use-invite-scanner";
import { useSignInActions, type SignInActionsOptions } from "@/account/ui/sign-in/use-sign-in-actions";
import { isNativePlatform } from "@/shared/device/native-platform";
import { useClientOnly } from "@/shared/device/use-client-only";
import { safeRedirect } from "@/shared/kernel/safe-redirect";

export interface UseAuthPanelOptions {
  supabase: SignInActionsOptions["supabase"];
}

export function useAuthPanel({ supabase }: UseAuthPanelOptions) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeRedirect(searchParams.get("next"));
  const {
    signInError,
    setSignInError,
    isGoogleLoading,
    isAppleLoading,
    handleAppleSignIn,
    handleGoogleSignIn,
  } = useSignInActions({ next, supabase });
  const appleRef = useRef<HTMLButtonElement>(null);
  const appleSignInAvailable = useClientOnly(isAppleSignInAvailable);
  const googleUnavailable = useClientOnly(
    () => isNativePlatform() && !isNativeGoogleSignInAvailable(),
  );
  const error = searchParams.get("error");
  const [dismissedError, setDismissedError] = useState(false);
  const googleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void prepareGoogleSignIn();
  }, []);

  const invite = useInviteScanner();

  const handleDismissError = () => {
    setDismissedError(true);
    setSignInError(null);
    if (appleSignInAvailable) {
      appleRef.current?.focus({ preventScroll: true });
    } else {
      googleRef.current?.focus({ preventScroll: true });
    }
    const params = new URLSearchParams(searchParams.toString());
    params.delete("error");
    router.replace(params.toString() ? `/auth?${params.toString()}` : "/auth");
  };

  const showError = (error === "callback_failed" && !dismissedError) || signInError !== null;

  return {
    mode: invite.mode,
    showError,
    signInError,
    handleDismissError,
    appleSignInAvailable,
    appleRef,
    isAppleLoading,
    isGoogleLoading,
    handleAppleSignIn,
    googleUnavailable,
    googleRef,
    handleGoogleSignIn,
    inviteRef: invite.inviteRef,
    backRef: invite.backRef,
    scanPaused: invite.scanPaused,
    handleScanDecode: invite.handleScanDecode,
    openScanner: invite.openScanner,
    closeScanner: invite.closeScanner,
  };
}

export type AuthPanelState = ReturnType<typeof useAuthPanel>;
