import Link from "next/link";
import { AlertCircle, X } from "lucide-react";
import { AppleSignInButton } from "@/account/ui/sign-in/apple-sign-in-button";
import { GoogleSignInButton } from "@/account/ui/sign-in/google-sign-in-button";
import { AUTH_LINK_BUTTON_CLASS } from "@/account/ui/sign-in/auth-panel-styles";
import type { AuthPanelState } from "@/account/ui/sign-in/use-auth-panel";
import { Button } from "@/shared/ui/button";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import styles from "./auth-panel.module.css";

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

export function AuthChooseView({ auth }: { auth: AuthPanelState }) {
  const { appleRef, googleRef } = auth;

  return (
    <div>
      <h1 className={cn(styles.title, "text-center text-auth-panel-title font-black")}>Bora dividir?</h1>
      <div className="mt-4.5 flex flex-col gap-2.5">
        {auth.showError && (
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
                {auth.signInError ?? "Não conseguimos concluir a entrada."}
              </p>
              <p className={cn(styles.errorBody, "mt-[3px] text-intro-support text-obj-ink-soft")}>
                Tente de novo com uma das opções abaixo.
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Dispensar aviso"
              onClick={auth.handleDismissError}
              className="-my-2.5 -ml-1 rounded-md text-obj-danger-ink hover:bg-destructive/14 hover:text-obj-danger-ink dark:hover:bg-destructive/14"
            >
              <X strokeWidth={2.4} aria-hidden="true" />
            </Button>
          </div>
        )}

        {auth.appleSignInAvailable && (
          <AppleSignInButton
            ref={appleRef}
            onClick={auth.handleAppleSignIn}
            pending={auth.isAppleLoading}
            disabled={auth.isAppleLoading || auth.isGoogleLoading}
          />
        )}

        {!auth.googleUnavailable && (
          <GoogleSignInButton
            ref={googleRef}
            onClick={auth.handleGoogleSignIn}
            pending={auth.isGoogleLoading}
            disabled={auth.isGoogleLoading || auth.isAppleLoading}
          />
        )}

        <p className={cn(styles.note, "text-center text-auth-note text-obj-ink-soft select-text")}>
          Ao continuar, você aceita os{" "}
          <Link href="/terms" prefetch={false} className="py-3.5 font-medium underline underline-offset-3">
            Termos de Uso
          </Link>{" "}
          e a{" "}
          <Link href="/privacy" prefetch={false} className="py-3.5 font-medium underline underline-offset-3">
            Política de Privacidade
          </Link>
          .
        </p>

        <div className="flex items-center gap-3 text-intro-support text-obj-ink-soft before:h-px before:flex-1 before:bg-obj-border after:h-px after:flex-1 after:bg-obj-border">
          ou
        </div>

        <Link href="/sala" prefetch={false} className={cn(buttonVariants({ variant: "link" }), AUTH_LINK_BUTTON_CLASS)}>
          <InviteQrIcon />
          Entrar em sala
        </Link>
      </div>
      <p
        className={cn(styles.note, "mt-3.5 text-center text-auth-note text-obj-ink-soft select-text intro-tiny:mt-2.5")}
      >
        Você pode exercer seus direitos pela LGPD (Lei 13.709/2018). Para excluir sua conta do Dividimos, primeiro
        acerte seus saldos.{" "}
        <Link href="/excluir-conta" prefetch={false} className="py-3.5 font-medium underline underline-offset-3">
          Veja como excluir e o que é mantido
        </Link>
        .
      </p>
    </div>
  );
}
