import { RefreshCw, WifiOff } from "lucide-react";
import { Button } from "@/shared/ui/button";
import type { PixPayloadErrorReason } from "./pix-payload";

interface PixErrorStateProps {
  reason: PixPayloadErrorReason;
  retrying: boolean;
  onRetry: () => void;
}

export function PixErrorState({ reason, retrying, onRetry }: PixErrorStateProps) {
  return (
    <>
      <WifiOff className="h-8 w-8 text-muted-foreground/50" />
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">
          Não foi possível gerar o QR code
        </p>
        <p className="text-xs text-muted-foreground">
          {reason === "rate-limited"
            ? "Muitas tentativas. Espere alguns segundos."
            : reason === "session"
              ? "Sua sessão expirou. Entre de novo para continuar."
              : reason === "denied" || reason === "invalid"
                ? "Não deu pra gerar esse código agora."
                : "Sem conexão? Confira a internet e tente de novo."}
        </p>
      </div>
      {(reason === "rate-limited" || reason === "unavailable") && (
        <Button
          variant="outline"
          size="lg"
          className="gap-2 rounded-lg"
          onClick={onRetry}
          pending={retrying}
          pendingLabel="Tentando…"
        >
          <RefreshCw className="h-4 w-4" />
          Tentar de novo
        </Button>
      )}
    </>
  );
}
