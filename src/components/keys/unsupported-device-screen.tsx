"use client";

import { CircleArrowUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { E2eeSupportFailure } from "@/lib/e2ee/support";

export type UnsupportedPlatform = "ios" | "android" | "web";

export interface UnsupportedDeviceScreenProps {
  platform: UnsupportedPlatform;
  failures: readonly E2eeSupportFailure[];
  onRetry: () => void;
}

const COPY: Record<UnsupportedPlatform, { title: string; body: string; how: string }> = {
  ios: {
    title: "Atualize o iOS",
    body: "Para proteger suas contas com criptografia, o Dividimos precisa do iOS 18.4 ou mais novo.",
    how: "A atualização fica em Ajustes › Geral › Atualização de Software.",
  },
  android: {
    title: "Atualize o Chrome",
    body: "Para proteger suas contas com criptografia, o Dividimos precisa do Chrome e do Android System WebView atualizados.",
    how: "Os dois se atualizam pela Play Store.",
  },
  web: {
    title: "Atualize seu navegador",
    body: "Para proteger suas contas com criptografia, o Dividimos precisa de um navegador atualizado.",
    how: "Funciona no Chrome, Edge, Firefox e Safari em versões recentes.",
  },
};

/** Blocking gate for devices whose WebCrypto lacks Ed25519/X25519. Same card as `NativeUpdateScreen`. */
export function UnsupportedDeviceScreen({
  platform,
  failures,
  onRetry,
}: UnsupportedDeviceScreenProps): React.JSX.Element {
  const copy = COPY[platform];
  const supportCode = failures.map((failure) => `${failure.reason} (${failure.detail})`).join("; ");
  return (
    <main className="flex min-h-full flex-1 items-center justify-center overflow-y-auto px-4 py-6">
      <div className="w-full max-w-sm space-y-6 rounded-2xl border bg-card p-6">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary-text">
          <CircleArrowUp aria-hidden="true" className="size-7" />
        </div>
        <div className="space-y-3">
          <h1 className="text-2xl leading-tight font-bold">{copy.title}</h1>
          <p className="text-base leading-relaxed text-muted-foreground">{copy.body}</p>
          <p className="text-sm leading-relaxed text-muted-foreground">{copy.how}</p>
          {failures.length > 0 && (
            <p className="text-xs leading-relaxed break-words text-muted-foreground">
              Código para o suporte: {supportCode}
            </p>
          )}
        </div>
        <Button type="button" size="lg" className="w-full" onClick={onRetry}>
          Tentar novamente
        </Button>
      </div>
    </main>
  );
}
