import { Check, Copy, Info } from "lucide-react";
import { Button } from "@/shared/ui/button";
import type { PaymentMode } from "@/settlements/domain/payment-pair";

interface PixPayFooterProps {
  mode: PaymentMode;
  copiaECola: string;
  copied: boolean;
  copyFailed: boolean;
  isSettling: boolean;
  isValidAmount: boolean;
  onCopy: () => void;
  onPay: () => void;
}

export function PixPayFooter({
  mode,
  copiaECola,
  copied,
  copyFailed,
  isSettling,
  isValidAmount,
  onCopy,
  onPay,
}: PixPayFooterProps) {
  let settleNotice = "Registrar não move dinheiro, só marca o pagamento no app.";
  if (copiaECola && mode === "pay") {
    settleNotice = "Pague no app do seu banco e retorne aqui para confirmar.";
  } else if (copiaECola) {
    settleNotice = "Quando o Pix cair na sua conta, confirme aqui.";
  }

  return (
    <div className="shrink-0 border-t border-border px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] compact:px-3 compact:pt-2">
      <p className="mb-2 flex items-start gap-1.5 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
        {settleNotice}
      </p>
      <div className="space-y-2 compact:flex compact:gap-2 compact:space-y-0 compact:[&>button]:flex-1">
        {copiaECola && <Button
          onClick={onCopy}
          variant="outline"
          className="w-full gap-2"
          disabled={!copiaECola || isSettling}
        >
          {copied ? (
            <>
              <Check className="h-4 w-4 text-success-text" />
              Copiado!
            </>
          ) : (
            <>
              <Copy className="h-4 w-4" />
              Copiar código Pix
            </>
          )}
        </Button>}
        {copyFailed && copiaECola && (
          <p className="break-all rounded-lg border border-border bg-muted/60 p-2.5 font-mono text-xs select-all">
            {copiaECola}
          </p>
        )}
        <Button
          onClick={onPay}
          variant={copiaECola ? "default" : "outline"}
          className="w-full gap-2"
          disabled={!isValidAmount}
          pending={isSettling}
          pendingLabel="Registrando…"
        >
              <Check className="h-4 w-4" />
              {!copiaECola ? "Registrar pagamento" : mode === "collect" ? "Já recebi" : "Já paguei"}
        </Button>
      </div>
    </div>
  );
}
