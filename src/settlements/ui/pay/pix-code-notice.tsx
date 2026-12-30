import { KeyRound, RefreshCw, WifiOff } from "lucide-react";
import { useState } from "react";
import { useMe } from "@/people/ui/use-me";
import { PixKeyDialog } from "@/settlements/ui/pix-key/pix-key-dialog";
import { Button } from "@/shared/ui/button";
import type { PixCodeFailure } from "./use-pix-code";

const REASONS: Record<Extract<PixCodeFailure, { status: "error" }>["reason"], string> = {
  "rate-limited": "Muitas tentativas. Espere alguns segundos.",
  session: "Sua sessão expirou. Entre de novo para continuar.",
  denied: "Não deu pra gerar esse código agora.",
  invalid: "Não deu pra gerar esse código agora.",
  unavailable: "Sem conexão? Confira a internet e tente de novo.",
};

interface PixCodeNoticeProps {
  failure: PixCodeFailure;
  recipientName: string;
  onRetry: () => void;
}

/** Why there is no Pix code to pay with, and the way out when there is one. */
export function PixCodeNotice({ failure, recipientName, onRetry }: PixCodeNoticeProps) {
  const me = useMe();
  const [adding, setAdding] = useState(false);
  const retryable =
    failure.status === "error" && (failure.reason === "rate-limited" || failure.reason === "unavailable");
  const Icon = failure.status === "error" ? WifiOff : KeyRound;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-panel border border-border bg-muted/30 p-3"
    >
      <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 text-sm leading-5">
        {failure.status === "missing-key-recipient" && <p>{recipientName} ainda não liberou a chave Pix neste grupo</p>}
        {failure.status === "missing-key-owner" && <p>Você ainda não cadastrou uma chave Pix</p>}
        {failure.status === "error" && (
          <>
            <p className="font-semibold">Não foi possível gerar o código Pix</p>
            <p className="text-muted-foreground">{REASONS[failure.reason]}</p>
          </>
        )}
      </div>
      {failure.status === "missing-key-owner" && me !== null && (
        <>
          <Button variant="outline" onClick={() => setAdding(true)}>
            Cadastrar chave Pix
          </Button>
          <PixKeyDialog open={adding} onOpenChange={setAdding} me={me} onSaved={onRetry} />
        </>
      )}
      {retryable && (
        <Button variant="outline" onClick={onRetry}>
          <RefreshCw aria-hidden="true" />
          Tentar de novo
        </Button>
      )}
    </div>
  );
}
