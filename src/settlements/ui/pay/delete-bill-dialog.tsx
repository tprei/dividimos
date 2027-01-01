"use client";

import { RefreshCw } from "lucide-react";
import { useId, useLayoutEffect, useRef, type JSX, type ReactNode } from "react";
import type { MoneyRead } from "@/groups/application/money-read";
import type { GroupPerson } from "@/groups/domain/event-names";
import { MONEY_READ_LABEL } from "@/groups/ui/money-read-state";
import { sentenceStart } from "@/people/domain/display-name";
import type { DeletionBlock, RecordedPayment } from "@/settlements/domain/bill-deletion";
import type { DebtAfter } from "@/settlements/domain/debts-after";
import { GroupPersonAvatar } from "@/settlements/ui/balances/group-person-avatar";
import { DebtsAfter } from "@/settlements/ui/pay/debts-after";
import { beyondReceivedOf, TOO_MANY_PAYMENTS, type RefundLine } from "@/settlements/ui/pay/guest-refund-copy";
import { RefundSums } from "@/settlements/ui/pay/refund-sums";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { ConfirmationDialog } from "@/shared/ui/confirmation-dialog";
import { Money } from "@/shared/ui/money";
import { PillButton } from "@/shared/ui/pill-button";
import { Skeleton } from "@/shared/ui/skeleton";

export type DeleteBillPayment = Omit<RecordedPayment, "expenseId" | "createdAt">;

export interface DeleteBillDialogProps {
  open: boolean;
  title: string;
  viewerId: string;
  /** Short name of anyone but the viewer. */
  nameOf: (personId: string) => string;
  /** The group's money. Until it is `ready` nobody knows which payments count, so the deletion stays locked. */
  read: MoneyRead;
  retrying: boolean;
  onRetry: () => void;
  /** Why nothing in the dialog can lead to the deletion. It replaces the payments, so nobody undoes one for nothing. */
  block: DeletionBlock | null;
  payments: readonly DeleteBillPayment[];
  /** Guests the viewer gives money back to. It is recorded along with the deletion. */
  refunds: readonly RefundLine[];
  /** The refunds take more payments than one write corrects. */
  tooMany: boolean;
  /** What whoever the deletion leaves worse off will owe once every payment is undone or corrected. */
  debtsAfter: readonly DebtAfter[];
  deleting: boolean;
  /** Why the last undo or the deletion failed. */
  error: string | null;
  onUndo: (paymentId: string) => void;
  onCancel: () => void;
  onDelete: () => void;
}

type LabelOf = (person: GroupPerson) => string;

const MAIN = "text-sm leading-5 font-semibold";
const SUB = "text-xs leading-4 text-muted-foreground";
const ONE_LINE = "truncate @max-[16rem]:whitespace-normal";
const APPEAR = "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200";

const LONGEST_STILL_LIST = 4;
const FADED_SCROLLER =
  "-mt-4 -mb-2.5 min-h-50 overflow-y-auto pt-2 pb-0.5 [mask-image:linear-gradient(transparent,black_0.5rem,black_calc(100%-0.5rem),transparent)]";

function whoCanUndo({ payer, receiver, canUndo }: DeleteBillPayment, labelOf: LabelOf): string | null {
  return canUndo ? null : `${labelOf(payer)} ou ${labelOf(receiver)} pode desfazer`;
}

function whyBlocked(block: DeletionBlock, labelOf: LabelOf): string {
  if (block.kind === "room") return "Só quem criou a sala pode excluir essa conta.";
  if (block.kind === "outsider") return "Peça pra quem criou essa conta excluir.";
  if (block.kind === "refund") {
    return `Não dá pra excluir porque ${labelOf(block.guest)} ficaria com dinheiro a receber.`;
  }
  return `Não dá pra excluir porque ${labelOf(block.person)} saiu do grupo.`;
}

function whatIsLeft(countedPayments: number): string {
  if (countedPayments === 0) return "Dá pra restaurar depois.";
  return `Falta desfazer ${countedPayments} ${countedPayments === 1 ? "pagamento" : "pagamentos"} pra excluir.`;
}

function PaymentRow({
  payment,
  labelOf,
  noteId,
  locked,
  onUndo,
}: {
  payment: DeleteBillPayment;
  labelOf: LabelOf;
  noteId: string;
  locked: boolean;
  onUndo: (paymentId: string) => void;
}) {
  const sentenceId = useId();
  const buttonId = useId();
  const { payer, receiver, amountCents, canUndo, state } = payment;
  const undone = state === "undone";
  const undoing = state === "undoing";
  const undoneRef = useRef<HTMLParagraphElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const shownState = useRef(state);

  useLayoutEffect(() => {
    const settled = state !== "undoing" && state !== shownState.current;
    shownState.current = state;
    if (!settled || document.activeElement !== document.body) return;
    const landing = state === "undone" ? undoneRef : undoRef;
    landing.current?.focus({ preventScroll: true });
  }, [state]);

  return (
    <li className="flex min-h-11 items-center gap-2.5">
      <span className="shrink-0 @max-[16rem]:hidden">
        <GroupPersonAvatar person={payer} />
      </span>
      <div className="min-w-0 flex-1 py-1">
        <p id={sentenceId} className={cn(MAIN, ONE_LINE, undone && "text-muted-foreground line-through")}>
          {sentenceStart(labelOf(payer))} pagou {labelOf(receiver)}
        </p>
        {undone ? (
          <p
            ref={undoneRef}
            tabIndex={-1}
            className={cn(
              SUB,
              ONE_LINE,
              APPEAR,
              "rounded-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            )}
          >
            <Money cents={amountCents} size="sm" className="mr-1 text-xs" /> Desfeito
          </p>
        ) : (
          <p className={cn(SUB, ONE_LINE)}>
            <Money cents={amountCents} size="sm" className="mr-1 text-xs" /> {whoCanUndo(payment, labelOf)}
          </p>
        )}
      </div>
      {canUndo && !undone && (
        <PillButton
          ref={undoRef}
          id={buttonId}
          tone="outline"
          aria-labelledby={`${buttonId} ${sentenceId}`}
          aria-describedby={noteId}
          disabled={locked}
          pending={undoing}
          onClick={() => {
            haptics.impact();
            onUndo(payment.id);
          }}
        >
          {undoing ? "Desfazendo…" : "Desfazer"}
        </PillButton>
      )}
    </li>
  );
}

export function DeleteBillDialog({
  open,
  title,
  viewerId,
  nameOf,
  read,
  retrying,
  onRetry,
  block,
  payments,
  refunds,
  tooMany,
  debtsAfter,
  deleting,
  error,
  onUndo,
  onCancel,
  onDelete,
}: DeleteBillDialogProps): JSX.Element {
  const noteId = useId();
  const labelOf: LabelOf = ({ id }) => (id === viewerId ? "você" : nameOf(id));
  const countedPayments = payments.filter(({ state }) => state !== "undone").length;
  const canStillUndo = payments.some(({ canUndo, state }) => canUndo && state !== "undone");
  const saysWhoOwes =
    debtsAfter.length > 0 ? countedPayments === 0 || refunds.length > 0 : beyondReceivedOf(refunds) > 0;

  let whyLocked: ReactNode = null;
  if (read === "loading") {
    whyLocked = (
      <div role="status" className="flex h-[1lh] items-center">
        <Skeleton className="h-3.5 w-44" />
        <span className="sr-only">Carregando pagamentos…</span>
      </div>
    );
  } else if (read === "error") {
    whyLocked = <span role="alert">{error ?? MONEY_READ_LABEL.error}</span>;
  } else if (read === "locked") {
    whyLocked = MONEY_READ_LABEL.locked;
  } else if (block) {
    whyLocked = whyBlocked(block, labelOf);
  }

  if (whyLocked) {
    return (
      <ConfirmationDialog
        open={open}
        title={`Excluir “${title}”?`}
        description={whyLocked}
        confirmLabel="Excluir conta"
        confirmDisabled
        cancelLabel={read === "ready" ? "Fechar" : undefined}
        onConfirm={onDelete}
        onCancel={onCancel}
      >
        {read === "error" && (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            pending={retrying}
            pendingLabel="Tentando…"
            onClick={() => {
              haptics.tap();
              onRetry();
            }}
          >
            <RefreshCw aria-hidden="true" />
            Tentar de novo
          </Button>
        )}
      </ConfirmationDialog>
    );
  }

  return (
    <ConfirmationDialog
      open={open}
      title={`Excluir “${title}”?`}
      description={tooMany ? TOO_MANY_PAYMENTS : <p role="status">{whatIsLeft(countedPayments)}</p>}
      confirmLabel="Excluir conta"
      confirmDisabled={tooMany || countedPayments > 0}
      cancelLabel={countedPayments < payments.length ? "Fechar" : undefined}
      pending={deleting}
      pendingLabel="Excluindo…"
      error={error}
      onConfirm={() => {
        haptics.impact();
        onDelete();
      }}
      onCancel={onCancel}
    >
      {payments.length > 0 && (
        <ul
          aria-label="Pagamentos dessa conta"
          className={cn(
            "@container",
            payments.length > LONGEST_STILL_LIST ? FADED_SCROLLER : "-mt-2",
            payments.length <= LONGEST_STILL_LIST && canStillUndo && "-mb-2",
          )}
        >
          {payments.map((payment) => (
            <PaymentRow
              key={payment.id}
              payment={payment}
              labelOf={labelOf}
              noteId={noteId}
              locked={deleting}
              onUndo={onUndo}
            />
          ))}
        </ul>
      )}
      {canStillUndo && (
        <p id={noteId} className={cn(SUB, "-mt-0.5")}>
          Desfazer não devolve o Pix
        </p>
      )}
      {refunds.length > 0 && <RefundSums lines={refunds} />}
      {saysWhoOwes && <DebtsAfter heading="Depois de excluir" debts={debtsAfter} viewerId={viewerId} nameOf={nameOf} />}
    </ConfirmationDialog>
  );
}
