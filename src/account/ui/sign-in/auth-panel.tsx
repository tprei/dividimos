"use client";

import { AlertCircle, ArrowLeft, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { QrScannerView } from "@/expenses/ui/receipt/qr-scanner-view";
import { AppleSignInButton } from "@/account/ui/sign-in/apple-sign-in-button";
import { GoogleSignInButton } from "@/account/ui/sign-in/google-sign-in-button";
import { Button } from "@/shared/ui/button";
import { useClientOnly } from "@/shared/device/use-client-only";
import { haptics } from "@/shared/device/haptics";
import { parseAssignmentRoomQrCode } from "@/rooms/domain/room-link";
import {
  appleSignIn,
  googleSignIn,
  isAppleSignInAvailable,
  isNativeGoogleSignInAvailable,
  prepareGoogleSignIn,
  startGoogleRedirect,
} from "@/account/infrastructure/native-sign-in";
import { isNativePlatform } from "@/shared/device/native-platform";
import { parseClaimQrCode } from "@/groups/domain/claim-link";
import { parseJoinQrCode } from "@/groups/domain/scanned-link";
import { safeRedirect } from "@/shared/kernel/safe-redirect";
import { createClient } from "@/shared/backend/supabase-browser";
import { storeAppleAuthorization } from "@/account/application/store-apple-credential";
import { cn } from "@/shared/ui/cn";
import styles from "./auth-panel.module.css";

type AuthMode = "choose" | "scan";
type FocusTarget = "back" | "invite";

const LINK_BUTTON_CLASS =
  "h-auto min-h-11 gap-2 rounded-md px-2 text-body-compact font-bold text-obj-primary-ink underline-offset-3";

function InviteQrIcon() {
  return (
    <svg
      className="size-[17px]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <path d="M14 14h3v3h-3zM20 14v.01M14 20v.01M17.5 17.5H21V21h-3.5z" />
    </svg>
  );
}

interface AuthPanelProps {
  className?: string;
}

export function AuthPanel({ className }: AuthPanelProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeRedirect(searchParams.get("next"));
  const supabase = createClient();
  const [mode, setMode] = useState<AuthMode>("choose");
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isAppleLoading, setIsAppleLoading] = useState(false);
  const appleRef = useRef<HTMLButtonElement>(null);
  const appleSignInAvailable = useClientOnly(isAppleSignInAvailable);
  const googleUnavailable = useClientOnly(
    () => isNativePlatform() && !isNativeGoogleSignInAvailable(),
  );
  const [scanPaused, setScanPaused] = useState(false);
  const error = searchParams.get("error");
  const [dismissedError, setDismissedError] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const googleRef = useRef<HTMLButtonElement>(null);
  const inviteRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<FocusTarget | null>(null);

  useEffect(() => {
    void prepareGoogleSignIn();
  }, []);

  useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (target === "back") backRef.current?.focus({ preventScroll: true });
    if (target === "invite") inviteRef.current?.focus({ preventScroll: true });
  }, [mode]);

  const handleScanDecode = useCallback(
    (data: string) => {
      const room = parseAssignmentRoomQrCode(data);
      if (room) {
        setScanPaused(true);
        router.push(room.url);
        return;
      }

      const claim = parseClaimQrCode(data);
      if (claim) {
        // Stop scanning on a recognized payload: a second decode of the same
        // frame would push the same route twice.
        setScanPaused(true);
        router.push(claim.url);
        return;
      }

      const join = parseJoinQrCode(data);
      if (join) {
        setScanPaused(true);
        router.push(join.url);
      }
    },
    [router],
  );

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

  const openScanner = () => {
    pendingFocus.current = "back";
    setMode("scan");
  };

  const closeScanner = () => {
    pendingFocus.current = "invite";
    setMode("choose");
  };

  const showError = (error === "callback_failed" && !dismissedError) || signInError !== null;

  return (
    <div
      className={cn(
        "intro-object mt-4.5 w-full max-w-85 flex-none rounded-2xl border border-obj-border bg-obj-card px-5.5 pt-6 pb-5 text-obj-ink shadow-intro-object",
        "intro-short:mt-3 intro-short:px-5 intro-short:pt-5 intro-short:pb-4 intro-narrow:px-4 intro-landscape:mt-0",
        className,
      )}
    >
      {mode === "choose" && (
        <div>
          <h1 className={cn(styles.title, "text-center text-auth-panel-title font-black")}>Bora dividir?</h1>
          <div className="mt-4.5 flex flex-col gap-2.5">
            {showError && (
              <div
                role="alert"
                className="intro-fade-up flex items-start gap-2.5 rounded-xl border border-destructive/24 bg-obj-danger-bg py-3 pr-1.5 pl-[13px]"
              >
                <AlertCircle
                  className="mt-0.5 size-[17px] flex-none text-obj-danger-ink"
                  strokeWidth={2.2}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <p className={cn(styles.errorTitle, "text-sm font-extrabold text-obj-danger-ink")}>
                    {signInError ?? "Não conseguimos concluir a entrada."}
                  </p>
                  <p className={cn(styles.errorBody, "mt-[3px] text-intro-support text-obj-ink-soft")}>
                    Tente de novo com uma das opções abaixo.
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Dispensar aviso"
                  onClick={handleDismissError}
                  className="-my-2.5 -ml-1 rounded-md text-obj-danger-ink hover:bg-destructive/14 hover:text-obj-danger-ink dark:hover:bg-destructive/14"
                >
                  <X strokeWidth={2.4} aria-hidden="true" />
                </Button>
              </div>
            )}

            {appleSignInAvailable && (
              <AppleSignInButton
                ref={appleRef}
                onClick={handleAppleSignIn}
                pending={isAppleLoading}
                disabled={isAppleLoading || isGoogleLoading}
              />
            )}

            {!googleUnavailable && (
              <GoogleSignInButton
                ref={googleRef}
                onClick={handleGoogleSignIn}
                pending={isGoogleLoading}
                disabled={isGoogleLoading || isAppleLoading}
              />
            )}

            <p className={cn(styles.note, "text-center text-auth-note text-obj-ink-soft select-text")}>
              Ao continuar, você aceita os{" "}
              <Link href="/terms" prefetch={false} className="font-medium underline underline-offset-3">
                Termos de Uso
              </Link>{" "}
              e a{" "}
              <Link href="/privacy" prefetch={false} className="font-medium underline underline-offset-3">
                Política de Privacidade
              </Link>
              .
            </p>

            <div className="flex items-center gap-3 text-intro-support text-obj-ink-soft before:h-px before:flex-1 before:bg-obj-border after:h-px after:flex-1 after:bg-obj-border">
              ou
            </div>

            <Button ref={inviteRef} variant="link" onClick={openScanner} className={LINK_BUTTON_CLASS}>
              <InviteQrIcon />
              Ler um convite
            </Button>
          </div>
          <p className={cn(styles.note, "mt-3.5 text-center text-auth-note text-obj-ink-soft select-text intro-tiny:mt-2.5")}>
            Você pode exercer seus direitos pela LGPD (Lei 13.709/2018). Para excluir sua conta do
            Dividimos, primeiro acerte seus saldos.{" "}
            <Link href="/excluir-conta" prefetch={false} className="font-medium underline underline-offset-3">
              Veja como excluir e o que é mantido
            </Link>
            .
          </p>
        </div>
      )}

      {mode === "scan" && (
        <div className="intro-fade-up intro-auth-fade">
          <Button
            ref={backRef}
            variant="link"
            onClick={closeScanner}
            className={cn(
              LINK_BUTTON_CLASS,
              "-mt-2 -ml-1.5 mb-1.5 flex justify-start text-obj-ink-soft hover:text-obj-ink hover:no-underline",
            )}
          >
            <ArrowLeft strokeWidth={2.4} aria-hidden="true" />
            Voltar
          </Button>
          <h1 className={cn(styles.title, "text-center text-auth-panel-title font-black")}>Ler convite</h1>
          <p className="mt-0.5 text-center text-body-compact text-obj-ink-soft">
            Aponte para o QR code do convite.
          </p>
          <div className="mt-3.5">
            <QrScannerView onDecode={handleScanDecode} paused={scanPaused} />
          </div>
          <p className="mt-2.5 text-center text-intro-support text-obj-ink-soft">
            Posicione o QR code do convite dentro do quadrado
          </p>
        </div>
      )}
    </div>
  );
}
