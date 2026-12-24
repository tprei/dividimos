import { Check, Copy, Info, QrCode, SlidersHorizontal } from "lucide-react";
import { BrandMark } from "@/shared/ui/brand-mark";
import { formatBRL } from "@/shared/kernel/cents";
import { Button } from "@/shared/ui/button";
import type { CopyState } from "./use-pix-copy";

interface PixPayFooterProps {
  collecting: boolean;
  /** The first name of the other person. */
  otherName: string;
  amountCents: number;
  copy: CopyState;
  code: string | null;
  preparing: boolean;
  hasFailure: boolean;
  showsQr: boolean;
  busy: boolean;
  amountValid: boolean;
  cannotRegister: boolean;
  onToggleView: () => void;
  onCopy: () => void;
  onRegister: () => void;
}

export function PixPayFooter({
  collecting,
  otherName,
  amountCents,
  copy,
  code,
  preparing,
  hasFailure,
  showsQr,
  busy,
  amountValid,
  cannotRegister,
  onToggleView,
  onCopy,
  onRegister,
}: PixPayFooterProps) {
  const copied = copy === "copied" || copy === "just-copied";
  const cannotCopy = busy || code === null || !amountValid;
  const registerLabel = hasFailure ? "Registrar pagamento" : collecting ? "Já recebi" : "Já paguei";
  return (
    <div className="shrink-0 space-y-2 px-4 pb-4 compact:px-3 compact:pb-3">
      <CopyStatus copy={copy} code={code} hint={collecting ? `Mande pra ${otherName}.` : "Pague no banco e volte aqui."} />
      {hasFailure && (
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Registrar não move dinheiro, só marca o pagamento no app.
        </p>
      )}
      <div className="@container flex flex-wrap gap-2">
        {!hasFailure && (
          <Button
            size="icon"
            variant="outline"
            aria-label={showsQr ? "Mudar valor" : "Mostrar QR code"}
            disabled={busy || !amountValid}
            onClick={onToggleView}
          >
            {showsQr ? <SlidersHorizontal aria-hidden="true" className="size-5" /> : <QrCode aria-hidden="true" className="size-5" />}
          </Button>
        )}
        {!hasFailure && (collecting || copied) && (
          <Button
            size="icon"
            variant="outline"
            aria-label={copied ? "Copiar de novo" : "Copiar código Pix"}
            disabled={cannotCopy}
            onClick={onCopy}
          >
            <Copy aria-hidden="true" className="size-5" />
          </Button>
        )}
        {hasFailure || collecting || copied ? (
          <Button
            className="h-auto min-h-11 min-w-0 flex-1 basis-32 px-3 py-1.5 text-base leading-tight whitespace-normal"
            disabled={cannotRegister}
            pending={busy}
            pendingLabel="Registrando…"
            onClick={onRegister}
          >
            <Check aria-hidden="true" />
            {registerLabel}
          </Button>
        ) : (
          <Button
            className="h-auto min-h-11 min-w-0 flex-1 basis-48 px-3 py-1.5 text-base leading-tight whitespace-normal"
            disabled={cannotCopy}
            onClick={onCopy}
          >
            {preparing ? <BrandMark state="working" /> : <Copy aria-hidden="true" className="hidden @[15rem]:block" />}
            <span className="min-w-0 text-balance">
              {amountCents > 0 ? `Copiar Pix de ${formatBRL(amountCents)}` : "Copiar Pix"}
            </span>
          </Button>
        )}
      </div>
      {!hasFailure && !collecting && !copied && (
        <Button
          variant="ghost"
          className="-mb-2 h-auto min-h-11 w-full whitespace-normal text-muted-foreground"
          disabled={cannotRegister}
          pending={busy}
          pendingLabel="Registrando…"
          onClick={onRegister}
        >
          Já paguei de outro jeito
        </Button>
      )}
    </div>
  );
}

/** Says what to do with the copied code, or shows it when the phone refused to copy. */
function CopyStatus({ copy, code, hint }: { copy: CopyState; code: string | null; hint: string }) {
  if (copy === "failed" && code !== null) {
    return <p className="rounded-lg border border-border bg-muted/60 p-2.5 font-mono text-xs break-all select-all">{code}</p>;
  }
  return (
    <p role="status" className="flex items-center justify-center gap-1.5 text-center text-sm text-muted-foreground empty:hidden">
      {(copy === "copied" || copy === "just-copied") && (
        <><Check aria-hidden="true" className="size-4 shrink-0 text-success-text" />Código copiado. {hint}</>
      )}
    </p>
  );
}
