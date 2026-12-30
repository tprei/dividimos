import { Check, Copy, Info, QrCode, SlidersHorizontal } from "lucide-react";
import { BrandMark } from "@/shared/ui/brand-mark";
import { formatBRL } from "@/shared/kernel/cents";
import { Button } from "@/shared/ui/button";
import { OpenBankAction, type BankOpening } from "./open-bank-action";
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
  /** The code was copied on an earlier visit, so the phone may have copied something else since. */
  copiedEarlier: boolean;
  /** Null when there is no bank to open: when charging, and on a computer. */
  bankOpening: BankOpening | null;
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
  copiedEarlier,
  bankOpening,
  onToggleView,
  onCopy,
  onRegister,
}: PixPayFooterProps) {
  const copied = copy === "copied" || copy === "just-copied";
  const cannotCopy = busy || code === null || !amountValid;
  const opening = copied && !copiedEarlier && !hasFailure ? bankOpening : null;
  const asksIfPaid = copied && (copiedEarlier || opening?.opened === true);
  const registerLabel = hasFailure ? "Registrar pagamento" : collecting ? "Já recebi" : "Já paguei";
  return (
    <div className="shrink-0 space-y-2 px-4 pb-4 compact:px-3 compact:pb-3">
      <CopyStatus
        copy={copy}
        code={code}
        hint={collecting ? `Mande pra ${otherName}.` : "Pague no banco e volte aqui."}
        question={asksIfPaid ? `Já pagou ${otherName}?` : undefined}
      />
      {hasFailure && (
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Registrar não move dinheiro, só marca o pagamento no app.
        </p>
      )}
      {opening && <OpenBankAction opening={opening} disabled={cannotCopy || copy === "just-copied"} />}
      <div className="@container flex flex-wrap gap-2">
        {!hasFailure && (
          <Button
            size="icon"
            variant="outline"
            aria-label={showsQr ? "Mudar valor" : "Mostrar QR code"}
            disabled={busy || !amountValid}
            onClick={onToggleView}
          >
            {showsQr ? (
              <SlidersHorizontal aria-hidden="true" className="size-5" />
            ) : (
              <QrCode aria-hidden="true" className="size-5" />
            )}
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
            variant={opening && !opening.opened ? "outline" : "default"}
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
function CopyStatus({
  copy,
  code,
  hint,
  question,
}: {
  copy: CopyState;
  code: string | null;
  hint: string;
  /** Takes the place of the hint once the person may have paid already. */
  question?: string;
}) {
  if (copy === "failed" && code !== null) {
    return (
      <p className="rounded-lg border border-border bg-muted/60 p-2.5 font-mono text-xs break-all select-all">{code}</p>
    );
  }
  return (
    <p role="status" className="text-center text-sm text-balance text-muted-foreground empty:hidden">
      {question === undefined ? (
        (copy === "copied" || copy === "just-copied") && (
          <>
            <Check aria-hidden="true" className="mr-1.5 inline size-4 align-text-bottom text-success-text" />
            Código copiado. {hint}
          </>
        )
      ) : (
        <span className="text-foreground">{question}</span>
      )}
    </p>
  );
}
