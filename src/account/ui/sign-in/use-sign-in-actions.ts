"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { storeAppleAuthorization } from "@/account/application/store-apple-credential";
import { appleSignIn, googleSignIn, startGoogleRedirect } from "@/account/infrastructure/native-sign-in";
import { haptics } from "@/shared/device/haptics";
import { isNativePlatform } from "@/shared/device/native-platform";

export interface SignInActionsOptions {
  next: string;
  supabase: Parameters<typeof appleSignIn>[0];
}

export function useSignInActions({ next, supabase }: SignInActionsOptions) {
  const router = useRouter();
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isAppleLoading, setIsAppleLoading] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);

  const handleAppleSignIn = async () => {
    setIsAppleLoading(true);
    setSignInError(null);
    haptics.tap();
    const result = await appleSignIn(supabase);
    if (result.status === "signed_in") {
      storeAppleAuthorization(result.authorizationCode);
      router.replace(`/auth/continue?next=${encodeURIComponent(next)}`);
      router.refresh();
      return;
    }
    setIsAppleLoading(false);
    if (result.status === "failed" && result.reason !== "busy") {
      haptics.error();
      setSignInError("Não conseguimos concluir a entrada com a Apple.");
    }
  };

  const handleGoogleSignIn = async () => {
    setIsGoogleLoading(true);
    setSignInError(null);
    haptics.tap();
    try {
      if (!isNativePlatform()) {
        await startGoogleRedirect(next);
        return;
      }

      const result = await googleSignIn(supabase);
      if (result.status === "signed_in") {
        // Go through /auth/continue so a first login makes the onboarded
        // decision before any invite or claim mutation runs, and returns
        // to this exact destination afterwards.
        router.replace(`/auth/continue?next=${encodeURIComponent(next)}`);
        router.refresh();
        return;
      }
      setIsGoogleLoading(false);
      if (result.status === "failed" && result.reason !== "busy") {
        haptics.error();
        setSignInError("Não conseguimos concluir a entrada com o Google.");
      }
    } catch {
      setIsGoogleLoading(false);
      haptics.error();
      setSignInError("Não conseguimos concluir a entrada com o Google.");
    }
  };

  return {
    isGoogleLoading,
    isAppleLoading,
    signInError,
    setSignInError,
    handleAppleSignIn,
    handleGoogleSignIn,
  };
}
