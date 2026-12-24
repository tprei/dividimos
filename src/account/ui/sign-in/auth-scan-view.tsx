import { ArrowLeft } from "lucide-react";
import { QrScannerView } from "@/expenses/ui/receipt/qr-scanner-view";
import { AUTH_LINK_BUTTON_CLASS } from "@/account/ui/sign-in/auth-panel-styles";
import type { AuthPanelState } from "@/account/ui/sign-in/use-auth-panel";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import styles from "./auth-panel.module.css";

export function AuthScanView({ auth }: { auth: AuthPanelState }) {
  const { backRef, closeScanner, handleScanDecode, scanPaused } = auth;

  return (
    <div className="intro-fade-up intro-auth-fade">
      <Button
        ref={backRef}
        variant="link"
        onClick={closeScanner}
        className={cn(
          AUTH_LINK_BUTTON_CLASS,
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
  );
}
