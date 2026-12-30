"use client";

import { CircleArrowUp } from "lucide-react";
import { Button } from "@/shared/ui/button";
import type { E2eeSupportFailure } from "@/keys/infrastructure/browser-support";

export type UnsupportedPlatform = "ios" | "android" | "web";

export interface UnsupportedDeviceScreenProps {
  platform: UnsupportedPlatform;
  failures: readonly E2eeSupportFailure[];
  retrying: boolean;
  onRetry: () => void;
}

type UnsupportedCopy = { title: string; body: string; how: string };

const COPY: Record<UnsupportedPlatform, UnsupportedCopy> = {
  ios: {
    title: "Atualize o iOS",
    // iOS floor: X25519 in Web Cryptography (probeX25519). Safari 18.4 notes list it as added:
    // https://developer.apple.com/documentation/safari-release-notes/safari-18_4-release-notes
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

const ANDROID_7_OR_OLDER_COPY: UnsupportedCopy = {
  title: "Seu Android é antigo demais",
  body: "Esta versão do Android não roda o Dividimos com segurança. Para proteger suas contas com criptografia, o Dividimos precisa do Android 8 ou mais novo.",
  how: "Use outro aparelho ou acesse dividimos.ai pelo navegador de um computador.",
};

function isAndroid7OrOlder(userAgent: string): boolean {
  const major = /Android (\d+)/.exec(userAgent)?.[1];
  return major !== undefined && Number(major) < 8;
}

/** Blocking gate for devices whose WebCrypto lacks Ed25519/X25519. Same card as `NativeUpdateScreen`. */
export function UnsupportedDeviceScreen({
  platform,
  failures,
  retrying,
  onRetry,
}: UnsupportedDeviceScreenProps): React.JSX.Element {
  const copy = isAndroid7OrOlder(navigator.userAgent) ? ANDROID_7_OR_OLDER_COPY : COPY[platform];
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
        <Button
          type="button"
          size="lg"
          className="w-full"
          pending={retrying}
          pendingLabel="Tentando…"
          onClick={onRetry}
        >
          Tentar novamente
        </Button>
      </div>
    </main>
  );
}
