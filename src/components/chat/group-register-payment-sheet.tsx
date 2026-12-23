"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AmountQuickAdd } from "@/components/bill/amount-quick-add";
import { PaymentCounterpartyPicker } from "@/components/chat/payment-counterparty-picker";
import {
  PendingOperationNotice,
  usePendingOperation,
} from "@/components/chat/pending-operation";
import { AmountChoice } from "@/components/shared/amount-choice";
import { GuestAvatar } from "@/components/shared/guest-avatar";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { discardChoice, useConfirmation } from "@/hooks/use-confirmation";
import { haptics } from "@/hooks/use-haptics";
import { formatBRL } from "@/lib/currency";
import { displayNames, firstNameOf } from "@/lib/people";
import { cn } from "@/lib/utils";

export type GroupPaymentStatus = "idle" | "confirming" | "error";

export interface GroupPaymentPerson {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface GroupPaymentCounterparty extends GroupPaymentPerson {
  handle: string;
  owedByMeCents: number;
  owedToMeCents: number;
}

export interface GroupPaymentResult {
  counterpartyId: string;
  payerIsSelf: boolean;
  amountCents: number;
  allowOverpay: boolean;
}

type GroupRegisterPaymentSheetProps = (
  | {
      guestReceipt?: never;
      currentUser: GroupPaymentPerson;
      counterparties: GroupPaymentCounterparty[];
      initialPayerIsSelf?: boolean;
    }
  | {
      guestReceipt: { id: string; name: string; amountCents: number; refused: boolean };
      currentUser?: never;
      counterparties?: never;
      initialPayerIsSelf?: never;
    }
) & {
  onConfirm: (result: GroupPaymentResult) => void;
  onDismiss: () => void;
  onLeavePending: () => void;
  status?: GroupPaymentStatus;
  errorMessage?: string;
};

/** The member you have the most open money with, in either direction. */
function largestBalanceId(counterparties: GroupPaymentCounterparty[]): string | null {
  let best: GroupPaymentCounterparty | null = null;
  for (const member of counterparties) {
    const open = Math.max(member.owedByMeCents, member.owedToMeCents);
    if (best === null || open > Math.max(best.owedByMeCents, best.owedToMeCents)) {
      best = member;
    }
  }
  return best?.id ?? null;
}

/**
 * When only one side of the pair owes, that side is almost certainly the
 * one paying; otherwise keep whatever direction the user already had.
 */
function directionWithDebt(
  member: GroupPaymentCounterparty | null,
  payerIsSelf: boolean,
): boolean {
  if (!member) return payerIsSelf;
  if (member.owedByMeCents > 0 && member.owedToMeCents === 0) return true;
  if (member.owedToMeCents > 0 && member.owedByMeCents === 0) return false;
  return payerIsSelf;
}

const NO_COUNTERPARTIES: GroupPaymentCounterparty[] = [];

export function GroupRegisterPaymentSheet({
  guestReceipt,
  currentUser,
  counterparties = NO_COUNTERPARTIES,
  initialPayerIsSelf = true,
  onConfirm,
  onDismiss,
  onLeavePending,
  status = "idle",
  errorMessage,
}: GroupRegisterPaymentSheetProps) {
  const people = currentUser ? [currentUser, ...counterparties] : counterparties;
  const names = displayNames(people, { style: "full", viewerId: currentUser?.id });
  const shortNames = displayNames(people, { style: "short", viewerId: currentUser?.id });

  const [selectedId, setSelectedId] = useState(() => largestBalanceId(counterparties));
  const counterparty = counterparties.find((member) => member.id === selectedId) ?? counterparties[0] ?? null;
  const [payerIsSelf, setPayerIsSelf] = useState(() => !guestReceipt && directionWithDebt(counterparty, initialPayerIsSelf));
  // Debt-derived direction only applies until the user picks one themselves.
  const [directionTouched, setDirectionTouched] = useState(false);
  // Null while the amount is simply the whole debt, which nobody typed and nobody loses by closing.
  const [chosenCents, setChosenCents] = useState<number | null>(null);
  const [amountValid, setAmountValid] = useState(true);
  const [overpaying, setOverpaying] = useState(false);
  // The optimistic ledger settles the debt before the server answers, so a sent payment keeps its own numbers.
  const [sent, setSent] = useState<{ debtCents: number; amountCents: number } | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { confirm, confirmation } = useConfirmation();

  const isConfirming = status === "confirming";
  const refused = guestReceipt?.refused === true;
  const uncapped = overpaying && !refused;
  const liveDebtCents = guestReceipt?.amountCents
    ?? (counterparty ? (payerIsSelf ? counterparty.owedByMeCents : counterparty.owedToMeCents) : 0);
  const wanted = chosenCents ?? liveDebtCents;
  const live = { debtCents: liveDebtCents, amountCents: uncapped ? wanted : Math.min(wanted, liveDebtCents) };
  const { debtCents, amountCents } = isConfirming && sent !== null ? sent : live;

  const hasDraft = !refused && (chosenCents !== null || !amountValid);
  useEffect(() => {
    if (!hasDraft) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDraft]);

  const { showPending, guardedDismiss } = usePendingOperation(status, async () => {
    if (hasDraft && !(await confirm(discardChoice("Descartar este pagamento?")))) return;
    onDismiss();
  });

  const otherId = guestReceipt?.id ?? counterparty?.id;
  const otherName = guestReceipt?.name ?? (counterparty ? (names.get(counterparty.id) ?? counterparty.name) : "");
  const otherShortName = guestReceipt
    ? firstNameOf(guestReceipt.name)
    : counterparty ? (shortNames.get(counterparty.id) ?? counterparty.name) : "";
  const formDisabled = isConfirming || refused;
  const isDisabled = formDisabled || amountCents <= 0 || !amountValid || !otherId;

  const startOver = () => {
    setChosenCents(null);
    setAmountValid(true);
  };
  const pickCounterparty = (member: GroupPaymentCounterparty) => {
    if (member.id === counterparty?.id) return;
    haptics.selectionChanged();
    setSelectedId(member.id);
    // The overpay override belongs to the pair, not the sheet.
    setOverpaying(false);
    startOver();
    if (!directionTouched) setPayerIsSelf(directionWithDebt(member, payerIsSelf));
  };
  const pickDirection = (next: boolean) => {
    setDirectionTouched(true);
    setPayerIsSelf(next);
    // Without a limit the number is the person's own; with one it belongs to the debt that just changed.
    if (!uncapped) startOver();
  };
  const toggleOverpaying = () => {
    startOver();
    setOverpaying(!overpaying);
  };
  const handleConfirm = () => {
    if (!otherId || isDisabled) return;
    setSent(live);
    onConfirm({ counterpartyId: otherId, payerIsSelf, amountCents, allowOverpay: overpaying });
  };

  const choosesPerson = counterparties.length > 1;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        // Every dismissal path goes through the pending-operation guard, so a
        // tap outside can never abandon a confirming ledger write.
        if (!next) guardedDismiss();
      }}
    >
      {confirmation}
      <DialogContent
        aria-busy={isConfirming}
        aria-describedby={undefined}
        data-testid="group-payment-sheet"
        initialFocus={titleRef}
        showCloseButton={!isConfirming}
        className="gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="shrink-0 flex-row items-center gap-3 px-4 pt-4 pb-1">
          {guestReceipt && <GuestAvatar id={guestReceipt.id} name={guestReceipt.name} />}
          {counterparty && !choosesPerson && (
            <UserAvatar id={counterparty.id} name={counterparty.name} avatarUrl={counterparty.avatarUrl} size="md" />
          )}
          <div className="min-w-0 flex-1">
            <DialogTitle ref={titleRef} tabIndex={-1} className="text-lg leading-6 outline-none">
              {guestReceipt ? "Registrar recebimento" : "Registrar pagamento"}
            </DialogTitle>
            {!choosesPerson && <p className="truncate text-sm text-muted-foreground" title={otherName}>{otherName}</p>}
          </div>
        </DialogHeader>

        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-2 pb-3 transition-opacity keyboard:gap-3",
            isConfirming && "pointer-events-none opacity-60",
          )}
        >
          {choosesPerson && (
            <PaymentCounterpartyPicker
              people={counterparties}
              selectedId={counterparty?.id}
              onPick={pickCounterparty}
              names={names}
              shortNames={shortNames}
              disabled={isConfirming}
            />
          )}

          {counterparty && !guestReceipt && (
            <SegmentedControl
              aria-label="Quem pagou?"
              value={payerIsSelf ? "self" : "other"}
              options={[
                { value: "self", label: "Você pagou" },
                { value: "other", label: `${otherShortName} pagou` },
              ]}
              onChange={(value) => pickDirection(value === "self")}
              disabled={isConfirming}
            />
          )}

          {uncapped ? (
            <OpenAmount
              label={payerIsSelf ? "Valor do pagamento" : "Valor recebido"}
              cents={amountCents}
              onChange={setChosenCents}
              onValidityChange={setAmountValid}
              disabled={formDisabled}
              note={debtCents === 0 ? null : guestReceipt
                ? "Se passar do que o convidado deve no grupo, a diferença vira crédito pra ele."
                : "O que passar da dívida vira crédito."}
            />
          ) : debtCents > 0 ? (
            <AmountChoice
              key={`${otherId}:${payerIsSelf}`}
              maxCents={debtCents}
              valueCents={amountCents}
              onChange={setChosenCents}
              onValidityChange={setAmountValid}
              tone={payerIsSelf ? "negative" : "positive"}
              label={payerIsSelf ? "Valor do pagamento" : "Valor recebido"}
              leftLabel={payerIsSelf ? "Depois disso, faltam" : `Depois disso, ${otherShortName} ainda deve`}
              disabled={formDisabled}
            />
          ) : (
            !refused && (
              <p className="py-2 text-center text-sm text-muted-foreground" data-testid="group-payment-settled">
                Vocês estão em dia nesse grupo.
              </p>
            )
          )}

          {status === "error" && errorMessage && (
            <div
              role="alert"
              className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive-text"
              data-testid="group-payment-error"
            >
              {errorMessage}
            </div>
          )}
        </div>

        <div className="shrink-0 px-4 pt-1 pb-4">
          <PendingOperationNotice
            show={showPending && isConfirming}
            body={guestReceipt
              ? "A conexão está demorando. Se o pagamento tiver sido registrado, ele aparece no grupo. Sair agora não duplica nada."
              : "A conexão está demorando. Se o pagamento tiver sido registrado, ele aparece aqui na conversa. Sair agora não duplica nada."}
            onLeave={onLeavePending}
            testId="group-payment-pending"
          />
          <Button
            className={cn(
              "min-h-12 w-full rounded-xl text-base",
              isConfirming && "bg-primary/70 text-primary-foreground opacity-100 disabled:opacity-100",
            )}
            onClick={handleConfirm}
            disabled={isDisabled}
            data-testid="group-payment-confirm"
          >
            {isConfirming ? (
              <>
                <Loader2 className="mr-1.5 size-4 motion-safe:animate-spin" aria-hidden="true" />
                Registrando…
              </>
            ) : amountCents > 0 ? `Registrar ${formatBRL(amountCents)}` : "Registrar"}
          </Button>
          {!formDisabled && (
            <Button variant="ghost" className="mt-1 -mb-2 w-full text-muted-foreground" onClick={toggleOverpaying} data-testid="group-payment-overpay-toggle">
              {overpaying
                ? debtCents > 0 ? `Voltar pra dívida de ${formatBRL(debtCents)}` : "Cancelar"
                : debtCents === 0 ? "Registrar pagamento mesmo assim" : payerIsSelf ? "Paguei a mais" : "Recebi a mais"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Any amount at all, for a payment that is not part of a debt or goes past it. */
function OpenAmount({ label, cents, onChange, onValidityChange, disabled, note }: {
  label: string;
  cents: number;
  onChange: (cents: number) => void;
  onValidityChange: (valid: boolean) => void;
  disabled: boolean;
  note: string | null;
}) {
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <div className="flex items-baseline justify-center gap-1.5">
        <span aria-hidden="true" className="text-xl font-bold text-muted-foreground">R$</span>
        <CurrencyInput
          autoFocus
          aria-label={label}
          valueCents={cents}
          onChangeCents={onChange}
          onValidityChange={onValidityChange}
          disabled={disabled}
          className={cn(
            "h-12 w-40 rounded-none border-0 border-b-2 border-border bg-transparent px-1 text-4xl font-bold focus-visible:border-primary focus-visible:ring-0 fine-only:text-4xl",
            cents === 0 && "text-muted-foreground/70",
          )}
          data-testid="group-payment-amount"
        />
      </div>
      {note && <p className="text-sm text-muted-foreground" data-testid="group-payment-overpay-note">{note}</p>}
      <div className="keyboard:hidden">
        <AmountQuickAdd valueCents={cents} onChangeCents={onChange} disabled={disabled} />
      </div>
    </div>
  );
}
