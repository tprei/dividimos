"use client";

import { useCallback, useMemo, useState } from "react";
import { DollarSign } from "lucide-react";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { AmountQuickAdd } from "@/expenses/ui/division/amount-quick-add";
import { displayNames } from "@/people/domain/display-name";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";
import { useAppViewport } from "@/shared/device/use-app-viewport";
import { usePendingOperation } from "@/settlements/ui/pay/pending-operation";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import { buildDescription, buildResult } from "@/conversations/domain/quick-charge-rules";
import { QuickChargeAmount } from "@/conversations/ui/quick-actions/quick-charge-amount";
import { QuickChargePayer } from "@/conversations/ui/quick-actions/quick-charge-payer";
import { QuickChargeNotices } from "@/conversations/ui/quick-actions/quick-charge-notices";
import { QuickChargeFooter } from "@/conversations/ui/quick-actions/quick-charge-footer";

export type QuickChargeStatus = "idle" | "confirming" | "confirmed" | "error" | "unknown";

export interface QuickChargeSheetProps {
  counterpartyName: string;
  counterpartyHandle: string;
  currentUserHandle: string;
  onConfirm: (result: TypedExpense) => void;
  onEdit: (result: TypedExpense) => void;
  onDismiss: () => void;
  onLeavePending: () => void;
  status?: QuickChargeStatus;
  errorMessage?: string;
  /** Result a pending or unknown send was built from; the form locks to it. */
  frozen?: TypedExpense;
  /** Control the form is positioned against. */
  anchor: HTMLElement | null;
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

      <QuickChargeAmount
        counterpartyName={counterpartyName}
        payerIsSelf={payerIsSelf}
        amountCents={amountCents}
        onAmountChange={setAmountCents}
        isLocked={isLocked}
      />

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

      <QuickChargePayer
        payerIsSelf={payerIsSelf}
        onPayerChange={setPayerIsSelf}
        isLocked={isLocked}
        labels={labels}
        currentUserHandle={currentUserHandle}
        counterpartyName={counterpartyName}
        counterpartyHandle={counterpartyHandle}
      />

      <QuickChargeNotices
        status={status}
        errorMessage={errorMessage}
        isUnknown={isUnknown}
        showPending={showPending}
        onLeavePending={onLeavePending}
      />

      <QuickChargeFooter
        isConfirming={isConfirming}
        isConfirmed={isConfirmed}
        isDisabled={isDisabled}
        isLocked={isLocked}
        payerIsSelf={payerIsSelf}
        onConfirm={handleConfirm}
        onEdit={handleEdit}
      />
      {confirmation}
      </PopoverContent>
    </Popover>
  );
}
