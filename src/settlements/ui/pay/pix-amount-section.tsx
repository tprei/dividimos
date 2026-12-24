import { Pencil, QrCode as QrCodeIcon } from "lucide-react";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { CurrencyInput } from "@/shared/ui/currency-input";
import { Money } from "@/shared/ui/money";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import type { PixQrCode } from "./use-pix-qr-code";
import type { PixSession } from "./use-pix-session";

interface PixAmountSectionProps {
  session: PixSession;
  qr: PixQrCode;
  mode: PaymentMode;
}

export function PixAmountSection({ session, qr, mode }: PixAmountSectionProps) {
  const { copiaECola, showPayQr, setShowPayQr } = qr;
  const {
    editingAmount,
    commitAmount,
    paymentCents,
    maxCents,
    isSettling,
    sliderMin,
    setRequestedCents,
    setEditingAmount,
    handleSliderChange,
    handleSliderKeyDown,
    isFullPayment,
    isValidAmount,
    halfAvailable,
    halfCents,
  } = session;

  return (
    <div className="min-w-0 text-center compact:flex-1">

      <div className="mt-3">
        {editingAmount ? (
          <label
            className={cn("flex items-center justify-center gap-1 text-3xl compact:text-2xl font-bold tabular-nums", mode === "pay" ? "text-destructive-text" : "text-success-text")}
            onBlur={commitAmount}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "Escape") {
                event.stopPropagation();
                commitAmount();
              }
            }}
          >
            <span className="sr-only">Editar valor</span>
            <span aria-hidden="true">R$</span>
            <CurrencyInput
              autoFocus
              valueCents={paymentCents}
              maxCents={maxCents}
              onChangeCents={setRequestedCents}
              aria-label="Editar valor"
              className="h-12 w-40 text-3xl font-bold text-inherit fine-only:text-3xl compact:h-11 compact:w-28 compact:text-2xl"
            />
          </label>
        ) : (
          <button
            type="button"
            onClick={() => setEditingAmount(true)}
            disabled={isSettling}
            aria-label={`Editar valor, ${formatBRL(paymentCents)}`}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Money cents={paymentCents} size="hero" tone={mode === "pay" ? "negative" : "positive"} className="compact:text-3xl" />
            <Pencil className="size-4 text-muted-foreground" aria-hidden="true" />
          </button>
        )}
        <div className="mt-3 flex items-center gap-2">
          <input
            type="range"
            min={sliderMin}
            max={maxCents}
            step={1}
            value={paymentCents}
            onChange={handleSliderChange}
            onKeyDown={handleSliderKeyDown}
            disabled={isSettling}
            aria-label="Valor do pagamento"
            aria-valuetext={formatBRL(paymentCents)}
          />
          <button
            type="button"
            onClick={() => { setRequestedCents(maxCents); haptics.selectionChanged(); }}
            disabled={isSettling}
            aria-pressed={paymentCents === maxCents}
            aria-label="Tudo"
            title="Tudo"
            className={`flex min-h-11 shrink-0 items-center justify-center rounded-full px-2 text-xs font-semibold transition-colors ${
              paymentCents === maxCents
                ? "text-primary-text"
                : "text-muted-foreground hover:text-primary-text"
            } disabled:opacity-50`}
          >
            Tudo
          </button>
          {halfAvailable && (
            <button
              type="button"
              onClick={() => { setRequestedCents(halfCents); haptics.selectionChanged(); }}
              disabled={isSettling}
              aria-pressed={paymentCents === halfCents}
              aria-label="Metade"
              title="Metade"
              className={`flex min-h-11 shrink-0 items-center justify-center rounded-full px-2 text-xs font-semibold transition-colors ${
                paymentCents === halfCents
                  ? "text-primary-text"
                  : "text-muted-foreground hover:text-primary-text"
              } disabled:opacity-50`}
            >
              Metade
            </button>
          )}
        </div>

        {!isFullPayment && isValidAmount && (
          <p className="mt-1 text-xs text-muted-foreground">
            Restam <Money cents={maxCents - paymentCents} size="sm" />
          </p>
        )}
      </div>

      {copiaECola && mode === "pay" && (
        <div className="mt-5 text-left compact:mt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-2 compact:w-full"
            aria-expanded={showPayQr}
            aria-controls="pix-qr-region"
            onClick={() => setShowPayQr((v) => !v)}
          >
            <QrCodeIcon className="h-4 w-4" />
            {showPayQr ? "Ocultar QR code" : "Mostrar QR code"}
          </Button>
        </div>
      )}
    </div>
  );
}
