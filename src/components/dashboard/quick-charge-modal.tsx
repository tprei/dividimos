"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, CircleAlert, Copy, Loader2, QrCode, RefreshCw, Share2, Zap } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  type PopoverContentProps,
} from "@/components/ui/popover";
import { AmountQuickAdd } from "@/components/bill/amount-quick-add";
import { formatBRL } from "@/lib/currency";
import { haptics } from "@/hooks/use-haptics";
import { discardChoice, useConfirmation } from "@/hooks/use-confirmation";
import { AnimatedCheckmark } from "@/components/shared/animated-checkmark";
import { ConfettiBurst } from "@/components/shared/confetti-burst";
import {
  cancelVendorCharge,
  confirmVendorCharge,
  recordVendorCharge,
} from "@/lib/sync/mutations-group";
import { getAuthGeneration } from "@/lib/sync/client";
import { LedgerError, ledgerErrorMessage } from "@/lib/sync/errors";
import { generateSelfPixCode } from "@/lib/sync/pix";
import { copyText } from "@/lib/platform/clipboard";
import { QrCanvas } from "@/components/shared/qr-canvas";
import type { VendorCharge } from "@/types/ledger";
import { useAppStore } from "@/stores/app-store";
import { Money } from "@/components/shared/money";
import { shareLink } from "@/lib/platform/share";
import { fade, popIn } from "@/lib/animations";
import { useClientOnly } from "@/hooks/use-client-only";
import { cn } from "@/lib/utils";

// Drawn at 3x the 148px tile so the code stays crisp on dense phone screens.
const CHARGE_QR_OPTIONS = { width: 444, margin: 2, color: { dark: "#1a1d2e", light: "#ffffff" } };

// The QR phase is taller than the amount form. Letting Base UI flip would move
// the surface to the other side of the button the moment the code appears, so
// the side stays fixed and overflow is absorbed by shifting instead.
const PINNED_SIDE: PopoverContentProps["collisionAvoidance"] = {
  side: "shift",
  align: "shift",
  fallbackAxisSide: "none",
};

// From md up the quick actions become a column at the top right of Home, with
// no room above but plenty to their left.
const WIDE_LAYOUT_QUERY = "(min-width: 48rem)";

function chargeErrorMessage(err: unknown): string {
  if (err instanceof LedgerError) return ledgerErrorMessage(err);
  if (err instanceof Error && err.message) return err.message;
  return "Não deu para gerar o Pix";
}

interface ChargeOperation {
  id: string;
  generation: number;
  authGeneration: number;
  controller: AbortController;
  amountCents: number;
  description: string | null;
  insertPromise: Promise<VendorCharge> | null;
  chargeId: string | null;
  cancellationPromise: Promise<void> | null;
  cancellationAttached: boolean;
  confirmationStarted: boolean;
  confirmed: boolean;
  abandoned: boolean;
}

interface FailedRecord {
  id: string;
  amountCents: number;
  description: string | null;
}

interface QuickChargeModalProps {
  open: boolean;
  onClose: () => void;
  onChargeConfirmed?: () => void;
  /** Control the form is positioned against. */
  anchor: HTMLElement | null;
}

export function QuickChargeModal({ open, ...props }: QuickChargeModalProps) {
  const failedRecordRef = useRef<FailedRecord | null>(null);
  return open ? <OpenQuickChargeModal {...props} failedRecordRef={failedRecordRef} /> : null;
}

function OpenQuickChargeModal({
  onClose,
  onChargeConfirmed,
  anchor,
  failedRecordRef,
}: Omit<QuickChargeModalProps, "open"> & { failedRecordRef: RefObject<FailedRecord | null> }) {
  const { confirm, confirmation } = useConfirmation();
  const abortRef = useRef<AbortController | null>(null);
  const autoCloseRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generationRef = useRef(0);
  const operationRef = useRef<ChargeOperation | null>(null);
  const activeRef = useRef(true);

  const [amountCents, setAmountCents] = useState(0);
  const [description, setDescription] = useState("");
  const [phase, setPhase] = useState<"input" | "qr" | "success">("input");
  const [copiaECola, setCopiaECola] = useState("");
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [qrStage, setQrStage] = useState<"generating" | "recording" | "recordFailed" | null>(null);
  const [error, setError] = useState("");
  const [isConfirming, setIsConfirming] = useState(false);
  const [confirmedAmount, setConfirmedAmount] = useState(0);
  const reducedMotion = useReducedMotion();
  const wideLayout = useClientOnly(() => window.matchMedia(WIDE_LAYOUT_QUERY).matches);
  const phaseVariants = reducedMotion ? fade : popIn;

  const requestCancellation = useCallback((operation: ChargeOperation, id: string) => {
    if (
      operation.cancellationPromise ||
      operation.confirmationStarted ||
      operation.confirmed ||
      getAuthGeneration() !== operation.authGeneration
    ) {
      return;
    }
    const cancellation = cancelVendorCharge(id);
    operation.cancellationPromise = cancellation;
    void cancellation.catch(() => {
      if (activeRef.current) {
        const message = "Não foi possível cancelar a cobrança. Tente novamente.";
        setError(message);
        toast.error(message);
      }
    });
  }, []);

  const attachCancellation = useCallback(
    (operation: ChargeOperation) => {
      if (!operation.insertPromise || operation.cancellationAttached) return;
      operation.cancellationAttached = true;
      void operation.insertPromise.then(
        (charge) => {
          operation.chargeId = charge.id;
          if (operation.abandoned) {
            requestCancellation(operation, charge.id);
          }
        },
        () => {
          // A failed insert created no row to cancel.
        },
      );
    },
    [requestCancellation],
  );

  const abandonGeneration = useCallback(() => {
    generationRef.current += 1;
    const operation = operationRef.current;
    if (operation) {
      operation.abandoned = true;
      operation.controller.abort();
      if (operation.chargeId) {
        requestCancellation(operation, operation.chargeId);
      }
    }
    operationRef.current = null;
    abortRef.current = null;
  }, [requestCancellation]);
  const isCurrentOperation = useCallback((operation: ChargeOperation) => {
    return (
      activeRef.current &&
      operationRef.current === operation &&
      generationRef.current === operation.generation &&
      getAuthGeneration() === operation.authGeneration &&
      !operation.abandoned &&
      !operation.controller.signal.aborted
    );
  }, []);

  useLayoutEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
      abandonGeneration();
      if (autoCloseRef.current) {
        clearTimeout(autoCloseRef.current);
        autoCloseRef.current = null;
      }
    };
  }, [abandonGeneration]);

  useEffect(() => {
    if (phase === "success" || (amountCents === 0 && !description)) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase, amountCents, description]);

  const generateQr = useCallback(async () => {
    if (!activeRef.current || amountCents <= 0) return;
    haptics.tap();

    abandonGeneration();
    setPhase("qr");
    setQrStage("generating");
    setCopiaECola("");
    setCopied(false);
    setError("");
    setCopyFailed(false);

    const controller = new AbortController();
    const operationDescription = description || null;
    const failed = failedRecordRef.current;
    const retry =
      failed && failed.amountCents === amountCents && failed.description === operationDescription
        ? failed
        : null;
    const operation: ChargeOperation = {
      id: retry?.id ?? crypto.randomUUID(),
      generation: ++generationRef.current,
      authGeneration: getAuthGeneration(),
      controller,
      amountCents,
      description: operationDescription,
      insertPromise: null,
      chargeId: null,
      cancellationPromise: null,
      cancellationAttached: false,
      confirmationStarted: false,
      confirmed: false,
      abandoned: false,
    };
    operationRef.current = operation;
    abortRef.current = controller;

    let code: string;
    try {
      code = await generateSelfPixCode({
        amountCents,
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      if (!isCurrentOperation(operation)) return;
      setQrStage(null);
      setError(chargeErrorMessage(err));
      haptics.error();
      return;
    }

    if (!isCurrentOperation(operation)) return;
    setQrStage("recording");
    // One in-flight attempt per id: an abandoned attempt cancels its id once it succeeds.
    if (retry && failedRecordRef.current === retry) failedRecordRef.current = null;

    const insertPromise = recordVendorCharge({
      id: operation.id,
      amountCents: operation.amountCents,
      description: operation.description,
    });
    operation.insertPromise = insertPromise;
    attachCancellation(operation);

    let charge: VendorCharge;
    try {
      charge = await insertPromise;
    } catch {
      failedRecordRef.current = {
        id: operation.id,
        amountCents: operation.amountCents,
        description: operation.description,
      };
      if (!isCurrentOperation(operation)) return;
      setQrStage("recordFailed");
      haptics.error();
      return;
    }
    operation.chargeId = charge.id;
    if (!isCurrentOperation(operation)) {
      if (operation.abandoned) requestCancellation(operation, charge.id);
      return;
    }
    useAppStore.getState().upsertVendorCharge(charge);
    setCopiaECola(code);
    setQrStage(null);
  }, [
    amountCents,
    description,
    failedRecordRef,
    abandonGeneration,
    isCurrentOperation,
    attachCancellation,
    requestCancellation,
  ]);

  const handleCopy = async () => {
    if (!copiaECola) return;
    if (await copyText(copiaECola)) {
      haptics.success();
      setCopied(true);
      setCopyFailed(false);
      toast.success("Código copiado");
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error(
        "Não foi possível copiar. Use o código abaixo para copiar manualmente.",
      );
      haptics.error();
      setCopyFailed(true);
    }
  };

  const handleShare = async () => {
    haptics.tap();
    const result = await shareLink({
      title: "Cobrança Pix",
      text: `${description ? `${description}\n` : ""}${formatBRL(amountCents)}\n${copiaECola}`,
      url: window.location.origin,
    });
    if (result === "shared") haptics.success();
    else if (result === "unsupported") await handleCopy();
  };

  const closeModal = useCallback(() => {
    if (autoCloseRef.current) {
      clearTimeout(autoCloseRef.current);
      autoCloseRef.current = null;
    }
    abandonGeneration();
    setPhase("input");
    setCopyFailed(false);
    setIsConfirming(false);
    onClose();
  }, [abandonGeneration, onClose]);
  const handleConfirm = useCallback(async () => {
    if (isConfirming) return;
    const operation = operationRef.current;
    if (!operation?.chargeId || !isCurrentOperation(operation) || !copiaECola) return;

    setIsConfirming(true);
    setConfirmedAmount(operation.amountCents);
    try {
      operation.confirmationStarted = true;
      const confirmed = await confirmVendorCharge(operation.chargeId);
      if (!isCurrentOperation(operation)) return;
      operation.confirmed = true;
      useAppStore.getState().upsertVendorCharge(confirmed);
      onChargeConfirmed?.();

      haptics.success();
      setPhase("success");
      autoCloseRef.current = setTimeout(closeModal, 2500);
    } catch {
      operation.confirmationStarted = false;
      if (operation.abandoned && operation.chargeId) {
        requestCancellation(operation, operation.chargeId);
      }
      if (!isCurrentOperation(operation)) return;
      setIsConfirming(false);
      toast.error("Erro ao confirmar. Tente novamente.");
      haptics.error();
    }
  }, [
    copiaECola,
    isConfirming,
    isCurrentOperation,
    closeModal,
    onChargeConfirmed,
    requestCancellation,
  ]);


  const handleSuccessClose = useCallback(() => {
    const operation = operationRef.current;
    if (operation) operation.confirmed = true;
    closeModal();
  }, [closeModal]);

  const handleBackToInput = useCallback(() => {
    if (isConfirming) return;
    abandonGeneration();
    setPhase("input");
    setCopiaECola("");
    setQrStage(null);
    setError("");
  }, [abandonGeneration, isConfirming]);

  const handleBackdropDismiss = useCallback(async () => {
    if (isConfirming && phase !== "success") return;
    if (phase === "success") {
      handleSuccessClose();
      return;
    }
    if ((amountCents > 0 || description) && !(await confirm(discardChoice("Descartar esta cobrança?")))) return;
    closeModal();
  }, [closeModal, handleSuccessClose, isConfirming, phase, amountCents, description, confirm]);

  const isPreparingQr = qrStage === "generating" || qrStage === "recording";
  const recordFailed = qrStage === "recordFailed";
  const qrReady = qrStage === null && !error && Boolean(copiaECola);

  return (
    <Popover
      open
      dismissable={!isConfirming}
      onOpenChange={(next) => {
        if (next) return;
        void handleBackdropDismiss();
      }}
    >
      <PopoverContent
        anchor={anchor}
        side={wideLayout ? "inline-start" : "bottom"}
        align="start"
        collisionAvoidance={PINNED_SIDE}
        data-testid="quick-charge-modal"
      >
        <AnimatePresence mode="wait" initial={false}>
          {phase === "success" ? (
            <motion.div
              key="success"
              variants={phaseVariants} initial="hidden" animate="visible" exit="exit"
              className="relative flex flex-col items-center py-6"
            >
              <ConfettiBurst />
              <AnimatedCheckmark size={72} className="text-success" />

              <PopoverTitle className="mt-4 text-xl">Pagamento recebido</PopoverTitle>
              <Money cents={confirmedAmount} size="lg" tone="positive" className="mt-1" />

              <Button
                variant="outline"
                size="lg"
                onClick={handleSuccessClose}
                className="mt-5"
              >
                Fechar
              </Button>
            </motion.div>
          ) : phase === "qr" ? (
            <motion.div
              key="qr"
              variants={phaseVariants} initial="hidden" animate="visible" exit="exit"
              className="flex flex-col gap-3"
            >
              <div className="flex flex-wrap gap-3">
                <div
                  className={cn(
                    "flex aspect-square w-[156px] max-w-full shrink-0 items-center justify-center self-start overflow-hidden rounded-xl border border-border",
                    qrReady ? "bg-paper p-1" : "bg-muted/40 p-3",
                  )}
                >
                  {qrReady ? (
                    <QrCanvas
                      value={copiaECola}
                      label={`QR Pix de ${formatBRL(amountCents)}`}
                      options={CHARGE_QR_OPTIONS}
                      className="size-full motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in-0 motion-safe:zoom-in-95"
                    />
                  ) : isPreparingQr ? (
                    <div role="status" className="flex flex-col items-center gap-2 text-center text-sm text-muted-foreground">
                      <Loader2 className="size-6 motion-safe:animate-spin" aria-hidden="true" />
                      {qrStage === "recording" ? (
                        <span className="text-balance">Registrando cobrança…</span>
                      ) : (
                        <span className="sr-only">Gerando código Pix</span>
                      )}
                    </div>
                  ) : recordFailed ? (
                    <div role="alert" className="flex flex-col items-center gap-2 text-center">
                      <CircleAlert className="size-5 text-destructive-text" aria-hidden="true" />
                      <p className="text-base/5 font-semibold text-balance">Não deu para registrar a cobrança.</p>
                    </div>
                  ) : error ? (
                    <p role="alert" className="text-center text-sm text-destructive-text">{error}</p>
                  ) : null}
                </div>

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
                      onClick={handleCopy}
                      disabled={!copiaECola || isConfirming}
                      className="w-full gap-1.5 px-3"
                    >
                      {copied ? (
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
                      onClick={handleShare}
                      disabled={!copiaECola || isConfirming}
                      className="w-full gap-1.5 px-3"
                    >
                      <Share2 aria-hidden="true" />
                      Compartilhar
                    </Button>
                  </div>
                </div>
              </div>

              {copyFailed && copiaECola && (
                <input
                  readOnly
                  value={copiaECola}
                  aria-label="Código Pix copia e cola"
                  onFocus={(event) => event.currentTarget.select()}
                  className="h-11 w-full rounded-[0.75rem] border border-border bg-muted/60 px-3 font-mono text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 fine-only:text-sm"
                />
              )}

              <div className="flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  size="lg"
                  onClick={handleBackToInput}
                  disabled={isConfirming}
                  className="px-3 text-sm text-muted-foreground"
                >
                  Alterar valor
                </Button>
                <Button
                  size="lg"
                  onClick={recordFailed ? generateQr : handleConfirm}
                  disabled={!recordFailed && (!copiaECola || isConfirming)}
                  focusableWhenDisabled={isPreparingQr}
                  className="flex-1 aria-disabled:bg-muted aria-disabled:text-muted-foreground"
                >
                  {recordFailed ? (
                    <>
                      <RefreshCw aria-hidden="true" />
                      Tentar de novo
                    </>
                  ) : isConfirming ? (
                    <>
                      <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />
                      Registrando...
                    </>
                  ) : (
                    <>
                      <Check aria-hidden="true" />
                      Já recebi
                    </>
                  )}
                </Button>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="input"
              variants={phaseVariants} initial="hidden" animate="visible" exit="exit"
            >
              <PopoverTitle className="flex items-center gap-1.5 text-base">
                <Zap className="size-4 text-success-text" aria-hidden="true" />
                Cobrar rápido
              </PopoverTitle>

              <div className="mt-2 flex flex-col gap-2">
                <label className="flex h-11 items-center gap-1.5 rounded-[0.75rem] border border-input bg-card px-3 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
                  <span className="text-lg leading-6 font-semibold text-muted-foreground">
                    R$
                  </span>
                  <CurrencyInput
                    valueCents={amountCents}
                    onChangeCents={setAmountCents}
                    autoFocus
                    className="-my-px h-11 min-w-0 flex-1 border-0 bg-transparent p-0 text-left text-2xl font-bold text-foreground shadow-none focus-visible:ring-0 fine-only:text-2xl"
                    aria-label="Valor da cobrança"
                  />
                </label>
                <AmountQuickAdd
                  valueCents={amountCents}
                  onChangeCents={(cents) => { setAmountCents(cents); haptics.selectionChanged(); }}
                  increments={[5, 10, 20, 50]}
                />
                <Input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Descrição (opcional)"
                  aria-label="Descrição (opcional)"
                  maxLength={100}
                />
                {error && (
                  <p role="alert" className="text-sm text-destructive-text">{error}</p>
                )}
              </div>

              <Button
                onClick={generateQr}
                className="mt-3 w-full gap-2"
                disabled={amountCents <= 0}
              >
                <QrCode className="h-4 w-4" />
                Gerar QR
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
        {confirmation}
      </PopoverContent>
    </Popover>
  );
}
