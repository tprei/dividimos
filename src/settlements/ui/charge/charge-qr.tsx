"use client";

import { Check, CircleAlert, Copy, QrCode, RefreshCw, Share2 } from "lucide-react";
import { formatBRL } from "@/shared/kernel/cents";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";
import { PopoverTitle } from "@/shared/ui/popover";
import { isPreparing, type QuickCharge } from "./use-quick-charge";
import { BrandMark } from "@/shared/ui/brand-mark";
import { QrCode as QrCodeView } from "@/shared/ui/qr-code";

function ChargeQrTile({ charge }: { charge: QuickCharge }) {
  const { amountCents, error, pix, qrStage } = charge;
  const qrReady = qrStage === null && !error && Boolean(pix.code);
  return (
    <div
      className={cn(
        "flex aspect-square w-[156px] max-w-full shrink-0 items-center justify-center self-start overflow-hidden rounded-xl border border-border",
        qrReady ? "bg-paper p-1" : "bg-muted/40 p-3",
      )}
    >
      {qrReady ? (
        <QrCodeView
          value={pix.code}
          label={`QR Pix de ${formatBRL(amountCents)}`}
          className="size-full motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in-0 motion-safe:zoom-in-95"
        />
      ) : isPreparing(charge) ? (
        <div role="status" className="flex flex-col items-center gap-2 text-center text-sm text-muted-foreground">
          <BrandMark state="working" className="size-10" />
          {qrStage === "recording" ? (
            <span className="text-balance">Registrando cobrança…</span>
          ) : (
            <span className="sr-only">Gerando código Pix</span>
          )}
        </div>
      ) : qrStage === "recordFailed" ? (
        <div role="alert" className="flex flex-col items-center gap-2 text-center">
          <CircleAlert className="size-5 text-destructive-text" aria-hidden="true" />
          <p className="text-base/5 font-semibold text-balance">Não deu para registrar a cobrança.</p>
        </div>
      ) : error ? (
        <p role="alert" className="text-center text-sm text-destructive-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function ChargeQr({ charge }: { charge: QuickCharge }) {
  const { amountCents, description, isConfirming, pix } = charge;
  const recordFailed = charge.qrStage === "recordFailed";
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <ChargeQrTile charge={charge} />

        <div className="flex min-w-[min(100%,8.5rem)] flex-1 flex-col">
          <PopoverTitle className="flex items-center gap-1 text-xs font-semibold text-muted-foreground">
            <QrCode className="size-3.5 text-primary-text" aria-hidden="true" />
            Cobrar via Pix
          </PopoverTitle>
          <Money
            cents={amountCents}
            size="lg"
            tone={recordFailed ? "neutral" : "positive"}
            className="mt-0.5 block leading-tight whitespace-normal"
          />
          {description && (
            <p className="truncate text-sm text-muted-foreground" title={description}>
              {description}
            </p>
          )}

          <div className="mt-auto flex flex-col gap-2 pt-2">
            <Button
              variant="outline"
              onClick={pix.copy}
              disabled={!pix.code || isConfirming}
              className="w-full gap-1.5 px-3"
            >
              {pix.copied ? (
                <>
                  <Check className="text-success-text" aria-hidden="true" />
                  Copiado!
                </>
              ) : (
                <>
                  <Copy aria-hidden="true" />
                  Copiar código
                </>
              )}
            </Button>
            <Button
              variant="outline"
              onClick={pix.share}
              disabled={!pix.code || isConfirming}
              className="w-full gap-1.5 px-3"
            >
              <Share2 aria-hidden="true" />
              Compartilhar
            </Button>
          </div>
        </div>
      </div>

      {pix.copyFailed && pix.code && (
        <input
          readOnly
          value={pix.code}
          aria-label="Código Pix copia e cola"
          onFocus={(event) => event.currentTarget.select()}
          className="h-11 w-full rounded-panel border border-border bg-muted/60 px-3 font-mono text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 fine-only:text-sm"
        />
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="ghost"
          size="lg"
          onClick={charge.backToInput}
          disabled={isConfirming}
          className="px-3 text-sm text-muted-foreground"
        >
          Alterar valor
        </Button>
        <Button
          size="lg"
          onClick={recordFailed ? charge.generate : charge.confirmReceived}
          disabled={!recordFailed && !pix.code}
          pending={isConfirming}
          pendingLabel="Registrando…"
          focusableWhenDisabled={isPreparing(charge)}
          className="flex-1 aria-disabled:bg-muted aria-disabled:text-muted-foreground"
        >
          {recordFailed ? (
            <>
              <RefreshCw aria-hidden="true" />
              Tentar de novo
            </>
          ) : (
            <>
              <Check aria-hidden="true" />
              Já recebi
            </>
          )}
        </Button>
      </div>
    </>
  );
}
