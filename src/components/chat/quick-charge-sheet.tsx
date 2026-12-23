"use client";

import { useCallback, useMemo, useState } from "react";
import { Check, DollarSign, Loader2, Pencil } from "lucide-react";
import { Popover, PopoverContent, PopoverTitle } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { AmountQuickAdd } from "@/components/bill/amount-quick-add";
import { PersonLabel } from "@/components/shared/person-label";
import { CurrencyInput } from "@/components/ui/currency-input";
import { formatBRL } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { displayNames } from "@/lib/people";
import { discardChoice, useConfirmation } from "@/hooks/use-confirmation";
import { useAppViewport } from "@/hooks/use-app-viewport";
import {
  PendingOperationNotice,
  usePendingOperation,
  UNKNOWN_OUTCOME_MESSAGE,
} from "@/components/chat/pending-operation";
import type { ChatExpenseResult } from "@/lib/chat-expense-parser";

export type QuickChargeStatus = "idle" | "confirming" | "confirmed" | "error" | "unknown";

export interface QuickChargeSheetProps {
  counterpartyName: string;
  counterpartyHandle: string;
  currentUserHandle: string;
  onConfirm: (result: ChatExpenseResult) => void;
  onEdit: (result: ChatExpenseResult) => void;
  onDismiss: () => void;
  onLeavePending: () => void;
  status?: QuickChargeStatus;
  errorMessage?: string;
  /** Result a pending or unknown send was built from; the form locks to it. */
  frozen?: ChatExpenseResult;
  /** Control the form is positioned against. */
  anchor: HTMLElement | null;
}

function buildDescription(
  amountCents: number,
  counterpartyName: string,
  payerIsSelf: boolean,
): string {
  if (amountCents <= 0) return "";
  return payerIsSelf
    ? `Cobrança de ${formatBRL(amountCents)} para ${counterpartyName}`
    : `Cobrança de ${formatBRL(amountCents)} de ${counterpartyName}`;
}

function buildResult(
  amountCents: number,
  description: string,
  payerIsSelf: boolean,
  counterpartyHandle: string,
): ChatExpenseResult {
  return {
    title: description || "Cobrança",
    amountCents,
    expenseType: "single_amount",
    splitType: "equal",
    allocations: [],
    items: [],
    participants: [
      {
        spokenName: counterpartyHandle,
        matchedHandle: counterpartyHandle,
        confidence: "high",
      },
    ],
    payerHandle: payerIsSelf ? "SELF" : counterpartyHandle,
    merchantName: null,
    confidence: "high",
  };
}

export function QuickChargeSheet({
  counterpartyName,
  counterpartyHandle,
  currentUserHandle,
  onConfirm,
  onEdit,
  onDismiss,
  onLeavePending,
  status = "idle",
  errorMessage,
  frozen,
  anchor,
}: QuickChargeSheetProps) {
  const labels = displayNames([
    { id: currentUserHandle, name: currentUserHandle },
    { id: counterpartyHandle, name: counterpartyName, handle: counterpartyHandle },
  ], { style: "short", viewerId: currentUserHandle });
  const [amountCents, setAmountCents] = useState(frozen?.amountCents ?? 0);
  const [description, setDescription] = useState(frozen?.title ?? "");
  const [descriptionEdited, setDescriptionEdited] = useState(frozen !== undefined);
  const [payerIsSelf, setPayerIsSelf] = useState(frozen ? frozen.payerHandle === "SELF" : true);

  const { confirm, confirmation } = useConfirmation();

  const { showPending, guardedDismiss } = usePendingOperation(status, async () => {
    const discard = status !== "unknown" && (amountCents > 0 || descriptionEdited);
    if (discard && !(await confirm(discardChoice("Descartar esta cobrança?")))) return;
    onDismiss();
  });
  const { keyboardOpen } = useAppViewport();

  const autoDescription = useMemo(
    () => buildDescription(amountCents, counterpartyName, payerIsSelf),
    [amountCents, counterpartyName, payerIsSelf],
  );

  const displayDescription = descriptionEdited ? description : autoDescription;

  const isConfirming = status === "confirming";
  const isConfirmed = status === "confirmed";
  const isUnknown = status === "unknown";
  const isLocked = isConfirming || isConfirmed || isUnknown;
  const isDisabled = isConfirming || isConfirmed || amountCents <= 0;

  const handleDescriptionChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setDescriptionEdited(true);
      setDescription(e.target.value);
    },
    [],
  );

  const handleConfirm = useCallback(() => {
    if (amountCents <= 0) return;
    const result = buildResult(
      amountCents,
      displayDescription,
      payerIsSelf,
      counterpartyHandle,
    );
    onConfirm(result);
  }, [amountCents, displayDescription, payerIsSelf, counterpartyHandle, onConfirm]);

  const handleEdit = useCallback(() => {
    const result = buildResult(
      amountCents,
      displayDescription,
      payerIsSelf,
      counterpartyHandle,
    );
    onEdit(result);
  }, [amountCents, displayDescription, payerIsSelf, counterpartyHandle, onEdit]);

  return (
    <Popover
      open
      onOpenChange={(next) => {
        // Dismissal always passes the pending-operation guard.
        if (!next) guardedDismiss();
      }}
    >
      <PopoverContent
        anchor={anchor}
        side="top"
        align="start"
        aria-busy={status === "confirming"}
        data-testid="quick-charge-sheet"
      >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10">
            <DollarSign className="h-4 w-4 text-primary-text" />
          </div>
          <PopoverTitle>Nova cobrança</PopoverTitle>
        </div>
      </div>

      <div className="mb-3 text-center">
        <div className="mb-1 text-xs text-muted-foreground">
          {payerIsSelf ? `Cobrar de ${counterpartyName}` : `Devo a ${counterpartyName}`}
        </div>
        <div className="flex items-center justify-center gap-1">
          <span className="text-lg font-bold text-muted-foreground">R$</span>
          <CurrencyInput
            valueCents={amountCents}
            onChangeCents={setAmountCents}
            disabled={isLocked}
            aria-label="Valor total"
            className="w-32 text-3xl font-bold fine-only:text-3xl"
            autoFocus
            data-testid="quick-charge-amount"
          />
        </div>
        {amountCents > 0 && (
          <div className="mt-1 text-xs text-muted-foreground" data-testid="quick-charge-preview">
            {formatBRL(amountCents)}
          </div>
        )}
      </div>

      {!keyboardOpen && (
        <div className="mb-3 flex justify-center">
          <AmountQuickAdd
            valueCents={amountCents}
            onChangeCents={setAmountCents}
            disabled={isLocked}
          />
        </div>
      )}

      <div className="mb-3">
        <input
          type="text"
          value={displayDescription}
          onChange={handleDescriptionChange}
          placeholder="Descrição (opcional)"
          className="h-11 w-full rounded-lg border bg-background px-3 text-base outline-none transition-colors focus:border-primary/50 disabled:cursor-not-allowed disabled:opacity-50 fine-only:text-sm"
          disabled={isLocked}
          data-testid="quick-charge-description"
        />
      </div>

      <div className="mb-4">
        <div className="mb-1.5 text-xs text-muted-foreground">Quem pagou?</div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setPayerIsSelf(true)}
            disabled={isLocked}
            className={`min-h-11 flex-1 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50 ${
              payerIsSelf
                ? "border-primary bg-primary/10 text-primary-text"
                : "border-border bg-background text-muted-foreground hover:border-primary/30"
            }`}
            data-testid="quick-charge-payer-self"
          >
            <PersonLabel name={labels.get(currentUserHandle) ?? "Você"} nameClassName="text-sm" />
          </button>
          <button
            type="button"
            onClick={() => setPayerIsSelf(false)}
            disabled={isLocked}
            className={`min-h-11 flex-1 rounded-xl border px-3 py-2 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50 ${
              !payerIsSelf
                ? "border-primary bg-primary/10 text-primary-text"
                : "border-border bg-background text-muted-foreground hover:border-primary/30"
            }`}
            data-testid="quick-charge-payer-other"
          >
            <PersonLabel name={counterpartyName} overrideName={labels.get(counterpartyHandle)} nameClassName="text-sm" />
          </button>
        </div>
      </div>

      {status === "error" && errorMessage && (
        <div
          className="mb-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-text"
          data-testid="quick-charge-error"
        >
          {errorMessage}
        </div>
      )}
      {isUnknown && (
        <div
          role="status"
          className="mb-3 rounded-xl border border-border bg-muted/50 p-3 text-xs text-muted-foreground"
          data-testid="quick-charge-unknown"
        >
          {UNKNOWN_OUTCOME_MESSAGE}
        </div>
      )}

      <PendingOperationNotice
        show={showPending && status === "confirming"}
        body="A conexão está demorando. Se a cobrança tiver sido registrada, ela aparece aqui na conversa. Sair agora não duplica nada."
        onLeave={onLeavePending}
        testId="quick-charge-pending"
      />

      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          className="flex-1"
          onClick={handleEdit}
          disabled={isLocked}
          data-testid="quick-charge-edit"
        >
          <Pencil className="mr-1.5 h-3.5 w-3.5" />
          Mais opções
        </Button>
        <Button
          size="sm"
          className={cn(
            "flex-1 rounded-lg transition-colors",
            isConfirmed && "bg-success text-success-foreground hover:bg-success/90",
          )}
          onClick={handleConfirm}
          disabled={isDisabled}
          data-testid="quick-charge-confirm"
        >
          {isConfirming ? (
            <>
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              Enviando…
            </>
          ) : isConfirmed ? (
            <>
              <Check className="mr-1.5 h-3.5 w-3.5" />
              {payerIsSelf ? "Cobrado!" : "Registrado!"}
            </>
          ) : (
            payerIsSelf ? "Cobrar" : "Registrar"
          )}
        </Button>
      </div>
      {confirmation}
      </PopoverContent>
    </Popover>
  );
}
