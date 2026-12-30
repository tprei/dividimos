"use client";

import { useCallback, useMemo, useState } from "react";
import { DollarSign } from "lucide-react";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { AmountQuickAdd } from "@/expenses/ui/division/amount-quick-add";
import { displayNames } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";
import { PaymentCounterpartyPicker } from "@/settlements/ui/pay/payment-counterparty-picker";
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
  /** Who can be charged. With more than one the form asks which. */
  people: readonly [Person, ...Person[]];
  currentUserHandle: string;
  onConfirm: (result: TypedExpense, person: Person) => void;
  onEdit: (result: TypedExpense, person: Person) => void;
  onDismiss: () => void;
  onLeavePending: () => void;
  status?: QuickChargeStatus;
  errorMessage?: string;
  /** Result a pending or unknown send was built from; the form locks to it. */
  frozen?: TypedExpense;
  /** Control the form is positioned against. */
  anchor: HTMLElement | null;
}

function QuickChargePerson({
  people,
  person,
  labels,
  onPick,
  disabled,
}: {
  people: readonly Person[];
  person: Person | undefined;
  labels: ReadonlyMap<string, string>;
  onPick: (handle: string) => void;
  disabled: boolean;
}) {
  if (people.length === 1 && person) return null;
  return (
    <PaymentCounterpartyPicker
      people={people}
      selectedId={person?.id}
      onPick={({ handle }) => onPick(handle)}
      names={new Map(people.map(({ id, name }) => [id, name]))}
      shortNames={new Map(people.map(({ id, handle, name }) => [id, labels.get(handle) ?? name]))}
      disabled={disabled}
    />
  );
}

export function QuickChargeSheet({
  people,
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
  const [personHandle, setPersonHandle] = useState<string | null>(
    frozen?.participants[0]?.matchedHandle ?? people[0].handle,
  );
  const person = people.find(({ handle }) => handle === personHandle);
  if (personHandle !== null && !person) setPersonHandle(null);
  const counterpartyName = person?.name ?? null;
  const labels = displayNames(
    [
      { id: currentUserHandle, name: currentUserHandle },
      ...people.map(({ name, handle }) => ({ id: handle, name, handle })),
    ],
    { style: "short", viewerId: currentUserHandle },
  );
  const [amountCents, setAmountCents] = useState(frozen?.amountCents ?? 0);
  const [amountValid, setAmountValid] = useState(true);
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
    () =>
      counterpartyName === null || !amountValid ? "" : buildDescription(amountCents, counterpartyName, payerIsSelf),
    [amountCents, amountValid, counterpartyName, payerIsSelf],
  );

  const displayDescription = descriptionEdited ? description : autoDescription;

  const isConfirming = status === "confirming";
  const isConfirmed = status === "confirmed";
  const isUnknown = status === "unknown";
  const isLocked = isConfirming || isConfirmed || isUnknown;
  const isDisabled = isConfirming || isConfirmed || amountCents <= 0 || !amountValid || !person;

  const handleDescriptionChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setDescriptionEdited(true);
    setDescription(e.target.value);
  }, []);

  const send = useCallback(
    (deliver: QuickChargeSheetProps["onConfirm"]) => {
      if (!person) return;
      deliver(buildResult(amountCents, displayDescription, payerIsSelf, person.handle), person);
    },
    [amountCents, displayDescription, payerIsSelf, person],
  );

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
        className="p-4"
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

        <QuickChargePerson
          people={people}
          person={person}
          labels={labels}
          onPick={setPersonHandle}
          disabled={isLocked}
        />

        <QuickChargeAmount
          counterpartyName={counterpartyName}
          payerIsSelf={payerIsSelf}
          amountCents={amountCents}
          onAmountChange={setAmountCents}
          amountValid={amountValid}
          onValidityChange={setAmountValid}
          isLocked={isLocked}
        />

        {!keyboardOpen && (
          <div className="mb-3 flex justify-center">
            <AmountQuickAdd valueCents={amountCents} onChangeCents={setAmountCents} disabled={isLocked} />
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

        {person && (
          <QuickChargePayer
            payerIsSelf={payerIsSelf}
            onPayerChange={setPayerIsSelf}
            isLocked={isLocked}
            labels={labels}
            currentUserHandle={currentUserHandle}
            counterpartyName={person.name}
            counterpartyHandle={person.handle}
          />
        )}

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
          isLocked={isLocked || !amountValid || !person}
          payerIsSelf={payerIsSelf}
          onConfirm={() => send(onConfirm)}
          onEdit={() => send(onEdit)}
        />
        {confirmation}
      </PopoverContent>
    </Popover>
  );
}
