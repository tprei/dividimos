"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, Info, Loader2, QrCode, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { NothingPending, PaymentRegistered } from "@/components/settlement/payment-outcome";
import { PixCodeNotice } from "@/components/settlement/pix-code-notice";
import { AmountChoice } from "@/components/shared/amount-choice";
import { preloadCelebration } from "@/components/shared/celebration";
import { Money } from "@/components/shared/money";
import { QrCard } from "@/components/shared/qr-card";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { discardChoice, useConfirmation } from "@/hooks/use-confirmation";
import { haptics } from "@/hooks/use-haptics";
import { usePixCode, type PixCodeState } from "@/hooks/use-pix-code";
import { formatBRL } from "@/lib/currency";
import { selectOutstandingCents } from "@/lib/ledger/debt-rows";
import { firstNameOf } from "@/lib/people";
import { copyText } from "@/lib/platform/clipboard";
import { LedgerError, ledgerErrorMessage } from "@/lib/sync/errors";
import { selectPairEdgeCents } from "@/stores/app-selectors";
import { useAppStore } from "@/stores/app-store";

/** "Já paguei" takes the place of the copy button, so a double tap on copy must not reach it. */
const AFTER_COPY_PAUSE_MS = 600;
const SUCCESS_MS = 2500;

type PixMode = "pay" | "collect";
type CopyState = "idle" | "just-copied" | "copied" | "failed";

/** What the screen showed when the payment was sent: the optimistic ledger already reads as settled. */
interface Sending {
  cents: number;
  maxCents: number;
  pix: PixCodeState;
}

export interface PixQrModalProps {
  open: boolean;
  onClose: () => void;
  recipientName: string;
  counterpartyId: string;
  counterpartyAvatarUrl?: string | null;
  /** Whose key the code carries: the counterparty when paying, the viewer when charging. */
  recipientUserId: string;
  groupId: string;
  mode?: PixMode;
  /** The code was copied on an earlier visit, so only the confirmation is missing. */
  resume?: { cents?: number };
  onMarkPaid: (amountCents: number, operationId: string) => Promise<void>;
  onSettlementComplete?: () => void;
}

export function PixQrModal({ open, ...props }: PixQrModalProps) {
  return open ? <OpenPixQrModal {...props} /> : null;
}

/** What is open between the viewer and the other person, and what is open the other way around. */
function usePairDebt(groupId: string, counterpartyId: string, mode: PixMode) {
  const meId = useAppStore((state) => state.me?.id ?? null);
  const [fromId, toId] = mode === "pay" ? [meId, counterpartyId] : [counterpartyId, meId];
  // The RPC cap decides whether the pair settled; the minimized edge, when it
  // still exists, is the amount the person tapped in the debt list.
  const capCents = useAppStore((state) => (fromId && toId ? selectOutstandingCents(state, groupId, fromId, toId) : 0));
  const edgeCents = useAppStore((state) => (fromId && toId ? selectPairEdgeCents(state, groupId, fromId, toId) : 0));
  const reverseCents = useAppStore((state) => (fromId && toId ? selectOutstandingCents(state, groupId, toId, fromId) : 0));
  return { capCents, maxCents: edgeCents > 0 ? edgeCents : capCents, reverseCents };
}

function OpenPixQrModal({
  onClose,
  recipientName,
  counterpartyId,
  counterpartyAvatarUrl,
  recipientUserId,
  groupId,
  mode = "pay",
  resume,
  onMarkPaid,
  onSettlementComplete,
}: Omit<PixQrModalProps, "open">) {
  preloadCelebration("moeda");
  const { confirm, confirmation } = useConfirmation();
  const me = useAppStore((state) => state.me);
  const debt = usePairDebt(groupId, counterpartyId, mode);
  const collecting = mode === "collect";

  const [requestedCents, setRequestedCents] = useState(resume?.cents ?? debt.maxCents);
  const [amountValid, setAmountValid] = useState(true);
  const [view, setView] = useState<"amount" | "qr">(collecting ? "qr" : "amount");
  const [copy, setCopy] = useState<CopyState>(resume === undefined ? "idle" : "copied");
  const [sending, setSending] = useState<Sending | null>(null);
  const [registeredCents, setRegisteredCents] = useState<number | null>(null);
  const operationId = useRef(crypto.randomUUID());
  const timer = useRef<number | undefined>(undefined);

  // Derived, never clamped into state: a debt that shrinks and grows back
  // while the dialog is open must not eat the amount the person chose.
  const liveCents = Math.min(requestedCents, debt.maxCents);
  const live = usePixCode({ groupId, recipientUserId, amountCents: liveCents });
  const { cents, maxCents, pix } = sending ?? { cents: liveCents, maxCents: debt.maxCents, pix: live.pix };

  const registered = registeredCents !== null;
  const nothingPending = sending === null && !registered && debt.capCents === 0;
  const finished = registered || nothingPending;
  const copied = copy === "copied" || copy === "just-copied";
  const hasDraft = !finished && !copied && cents !== maxCents;
  const failure = pix.status === "loading" || pix.status === "ready" ? null : pix;
  const showsQr = view === "qr" && failure === null;

  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (nothingPending) haptics.success();
  }, [nothingPending]);

  useEffect(() => {
    if (!hasDraft) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDraft]);

  const changeAmount = (next: number) => {
    setRequestedCents(next);
    setCopy("idle");
  };

  const handleCopy = async () => {
    if (pix.status !== "ready") return;
    if (!(await copyText(pix.code))) {
      haptics.error();
      toast.error("Não foi possível copiar. Use o código abaixo para copiar manualmente.");
      setCopy("failed");
      return;
    }
    haptics.success();
    setCopy("just-copied");
    timer.current = window.setTimeout(() => setCopy((current) => (current === "just-copied" ? "copied" : current)), AFTER_COPY_PAUSE_MS);
    if (!collecting) {
      useAppStore.getState().noteCopiedPix({ groupId, counterpartyId, cents, copiedAt: new Date().toISOString() });
    }
  };

  const finish = () => {
    window.clearTimeout(timer.current);
    try {
      onSettlementComplete?.();
    } finally {
      onClose();
    }
  };

  const handleRegister = async () => {
    if (cents <= 0 || sending !== null) return;
    setSending({ cents, maxCents, pix });
    try {
      await onMarkPaid(cents, operationId.current);
      haptics.success();
      setRegisteredCents(cents);
      timer.current = window.setTimeout(finish, SUCCESS_MS);
    } catch (error) {
      if (error instanceof LedgerError && error.code === "fact_rejected") operationId.current = crypto.randomUUID();
      if (error instanceof LedgerError && error.code === "amount_exceeds_debt") {
        // The ledger moved under us; the mutation's rollback/refresh restores
        // the nets and the displayed amount re-derives from them. Just tell
        // the user to recheck — never surface the RPC error itself.
        toast("O valor mudou. Confira e tente de novo.");
        return;
      }
      toast.error(ledgerErrorMessage(error));
      haptics.error();
    } finally {
      setSending(null);
    }
  };

  const closeWithChoice = async () => {
    if (!hasDraft || (await confirm(discardChoice("Descartar este pagamento?")))) onClose();
  };

  const busy = sending !== null;
  const cannotRegister = busy || cents <= 0 || !amountValid || copy === "just-copied";
  const registerLabel = failure ? "Registrar pagamento" : collecting ? "Já recebi" : "Já paguei";

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) void closeWithChoice();
      }}
      dismissable={!busy && !finished}
      modal
    >
      {confirmation}
      <DialogContent showCloseButton={!busy && !finished} initialFocus={false} className="overflow-hidden p-0">
        <AnimatePresence mode="wait" initial={false}>
          {registered ? (
            <PaymentRegistered key="registered" cents={registeredCents} name={recipientName} received={collecting} onClose={finish} />
          ) : nothingPending ? (
            <NothingPending key="settled" name={recipientName} reverseCents={debt.reverseCents} collecting={collecting} onClose={finish} />
          ) : (
            <motion.div key="form" exit={{ opacity: 0 }} className="flex min-h-0 flex-1 flex-col">
              <div data-testid="pix-qr-body" className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pt-4 pb-3 compact:pt-3 compact:pb-2">
                <div className="flex items-center gap-3 pr-10">
                  <UserAvatar id={counterpartyId} name={recipientName} avatarUrl={counterpartyAvatarUrl} size="md" />
                  <DialogTitle className="min-w-0 truncate text-lg" title={recipientName}>
                    {collecting ? "Cobrar" : "Pagar"} {recipientName}
                  </DialogTitle>
                </div>
                {showsQr ? (
                  <QrCard
                    value={pix.status === "ready" ? pix.code : null}
                    label={`QR Pix de ${formatBRL(cents)}`}
                    face={collecting
                      ? me && <UserAvatar id={me.id} name={me.name} avatarUrl={me.avatarUrl} size="sm" />
                      : <UserAvatar id={counterpartyId} name={recipientName} avatarUrl={counterpartyAvatarUrl} size="sm" />}
                    title={collecting && me ? me.name : recipientName}
                    detail={<Money cents={cents} size="sm" />}
                  />
                ) : (
                  <AmountChoice
                    maxCents={maxCents}
                    valueCents={cents}
                    onChange={changeAmount}
                    onValidityChange={setAmountValid}
                    tone={collecting ? "positive" : "negative"}
                    label="Valor do pagamento"
                    leftLabel={collecting ? `Depois disso, ${firstNameOf(recipientName)} ainda deve` : "Depois disso, faltam"}
                    disabled={busy}
                  />
                )}
                {failure && <PixCodeNotice failure={failure} recipientName={recipientName} onRetry={live.retry} />}
              </div>

              <div className="shrink-0 space-y-2 px-4 pb-4 compact:px-3 compact:pb-3">
                <CopyStatus copy={copy} code={pix.status === "ready" ? pix.code : null} hint={collecting ? `Mande pra ${firstNameOf(recipientName)}.` : "Pague no banco e volte aqui."} />
                {failure && (
                  <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
                    <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    Registrar não move dinheiro, só marca o pagamento no app.
                  </p>
                )}
                <div className="flex gap-2">
                  {!failure && (
                    <Button
                      size="icon"
                      variant="outline"
                      aria-label={showsQr ? "Mudar valor" : "Mostrar QR code"}
                      disabled={busy || !amountValid}
                      onClick={() => setView(showsQr ? "amount" : "qr")}
                    >
                      {showsQr ? <SlidersHorizontal aria-hidden="true" className="size-5" /> : <QrCode aria-hidden="true" className="size-5" />}
                    </Button>
                  )}
                  {!failure && (collecting || copied) && (
                    <Button
                      size="icon"
                      variant="outline"
                      aria-label={copied ? "Copiar de novo" : "Copiar código Pix"}
                      disabled={busy || pix.status !== "ready" || !amountValid}
                      onClick={handleCopy}
                    >
                      <Copy aria-hidden="true" className="size-5" />
                    </Button>
                  )}
                  {failure || collecting || copied ? (
                    <Button className="flex-1 text-base" disabled={cannotRegister} onClick={handleRegister}>
                      {busy ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Check aria-hidden="true" />}
                      {busy ? "Registrando..." : registerLabel}
                    </Button>
                  ) : (
                    <Button className="flex-1 text-base" disabled={busy || pix.status !== "ready" || !amountValid} onClick={handleCopy}>
                      {pix.status === "loading" && cents > 0 ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Copy aria-hidden="true" />}
                      Copiar código Pix
                    </Button>
                  )}
                </div>
                {!failure && !collecting && !copied && (
                  <Button variant="ghost" className="-mb-2 w-full text-muted-foreground" disabled={cannotRegister} onClick={handleRegister}>
                    {busy ? "Registrando..." : "Já paguei de outro jeito"}
                  </Button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContent>
    </Dialog>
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
