"use client";

import { useId, useMemo, useState } from "react";
import { useUnsavedWarning } from "@/shared/device/use-unsaved-warning";
import type { QuickGuest, QuickSplitForm } from "@/conversations/domain/quick-expense";
import { SplitEditor } from "@/expenses/ui/division/split-editor";
import { type SplitDraftControls, useSplitDraft } from "@/expenses/ui/division/use-split-draft";
import { AmountField } from "@/expenses/ui/wizard/amount-field";
import { displayNames } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";
import { PaymentCounterpartyPicker } from "@/settlements/ui/pay/payment-counterparty-picker";
import { UNKNOWN_OUTCOME_MESSAGE } from "@/settlements/ui/pay/pending-operation";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";

export type QuickSplitStatus = "idle" | "confirming" | "confirmed" | "error" | "unknown";

const NO_GUESTS: readonly QuickGuest[] = [];

export interface QuickSplitSheetProps {
  viewerId: string;
  /** Everyone with an account who can be in the bill, the viewer included. Keep the same array between renders. */
  people: readonly Person[];
  /** The guests of the group, who can be in the bill but never pay it. Keep the same array between renders. */
  guests?: readonly QuickGuest[];
  /** Who the split starts with, everyone when absent. */
  includedIds?: readonly string[];
  onClose: () => void;
  onConfirm: (form: QuickSplitForm) => void;
  status?: QuickSplitStatus;
  errorMessage?: string;
  /** Form the sheet was opened from while a send is pending or unknown; the form locks to it. */
  frozen?: QuickSplitForm;
}

function PeopleFields({
  viewerId,
  people,
  guests,
  payerId,
  onPickPayer,
  split,
  payerAlone,
}: {
  viewerId: string;
  people: readonly Person[];
  guests: readonly QuickGuest[];
  payerId: string;
  onPickPayer: (id: string) => void;
  split: SplitDraftControls;
  payerAlone: boolean;
}) {
  const consumedId = useId();
  const { draft } = split;
  const consumers = [
    ...people.map(({ id, name, avatarUrl, handle }) => ({ id, name, avatarUrl, handle, isGuest: false })),
    ...guests.map(({ id, name }) => ({ id, name, avatarUrl: null, isGuest: true })),
  ];
  const shortNames = displayNames(consumers, { style: "short", viewerId });
  return (
    <>
      <div className="split-typing:hidden">
        <PaymentCounterpartyPicker
          title="Quem pagou?"
          people={people}
          guests={guests}
          selectedId={payerId}
          onPick={({ id }) => onPickPayer(id)}
          names={displayNames(people, { style: "full", viewerId })}
          shortNames={shortNames}
          disabled={false}
        />
      </div>
      <section aria-labelledby={consumedId}>
        <h3 id={consumedId} className="mb-2 text-sm text-muted-foreground split-typing:hidden">
          Quem consumiu?
        </h3>
        <SplitEditor
          label="Quem consumiu"
          people={consumers.map(({ id, name, avatarUrl, isGuest }) => ({
            id,
            name,
            label: shortNames.get(id) ?? name,
            avatarUrl,
            isGuest,
          }))}
          mode={draft.mode}
          onModeChange={split.setMode}
          included={draft.included}
          onToggle={split.toggle}
          basisPointsById={draft.percent.shares}
          centsById={split.centsById}
          onShareChange={split.setShare}
          completable={split.completable}
          onComplete={split.complete}
          onSplitEvenly={split.canSplitEvenly ? split.splitEvenly : null}
          emptyText="Escolha quem consumiu."
          shareVerb="consumiu"
          remainderCents={split.remainderCents}
          fadesOut
        />
        {payerAlone && (
          <p role="status" className="mt-2 px-1 text-xs text-muted-foreground">
            Escolha mais alguém pra dividir.
          </p>
        )}
      </section>
    </>
  );
}

export function QuickSplitSheet({
  viewerId,
  people,
  guests = NO_GUESTS,
  includedIds,
  onClose,
  onConfirm,
  status = "idle",
  errorMessage,
  frozen,
}: QuickSplitSheetProps) {
  const [title, setTitle] = useState(frozen?.title ?? "");
  const [totalCents, setTotalCents] = useState(frozen?.totalCents ?? 0);
  const [isAmountValid, setIsAmountValid] = useState(true);
  const [payerId, setPayerId] = useState(frozen?.payerId ?? viewerId);
  const peopleIds = useMemo(() => [...people, ...guests].map(({ id }) => id), [people, guests]);
  const split = useSplitDraft({
    peopleIds,
    totalCents,
    seed: () => frozen ?? { mode: "equal", included: includedIds ?? peopleIds },
    includeNewcomers: false,
  });
  const { draft, centsById, remainderCents } = split;

  const isConfirming = status === "confirming";
  const isConfirmed = status === "confirmed";
  const isDisabled = isConfirming || isConfirmed;
  const isUnknown = status === "unknown";
  const { confirm, confirmation } = useConfirmation();
  const dirty = !isConfirmed && (title.trim().length > 0 || totalCents > 0);
  useUnsavedWarning(dirty);

  const payerAlone = draft.included.length === 1 && draft.included[0] === payerId;
  const isValid =
    title.trim().length > 0 &&
    totalCents > 0 &&
    isAmountValid &&
    draft.included.length > 0 &&
    !payerAlone &&
    remainderCents === 0;

  const handleClose = async () => {
    if (isDisabled) return;
    if (dirty && !isUnknown && !(await confirm(discardChoice("Descartar esta conta?")))) return;
    onClose();
  };

  return (
    <Dialog
      open
      dismissable={!isDisabled}
      onOpenChange={(next) => {
        if (!next) void handleClose();
      }}
    >
      {confirmation}
      <DialogContent
        showCloseButton={false}
        aria-busy={isConfirming}
        aria-describedby={undefined}
        className="gap-0 overflow-hidden p-0"
        data-testid="quick-split-sheet"
      >
        <DialogHeader className="shrink-0 px-4 pt-4 pb-1">
          <DialogTitle className="leading-6">Dividir conta</DialogTitle>
        </DialogHeader>
        <fieldset disabled={isDisabled || isUnknown} className="group/form contents">
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-2 pb-3 transition-opacity group-disabled/form:opacity-60 keyboard:gap-3">
            <Input
              type="text"
              placeholder="O que vocês dividiram?"
              aria-label="Nome da conta"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              data-testid="quick-split-title"
            />
            <div className="split-typing:hidden">
              <AmountField
                valueCents={totalCents}
                onChangeCents={setTotalCents}
                onValidityChange={setIsAmountValid}
                autoFocus={false}
              />
              {!isAmountValid && (
                <p role="alert" className="mt-1 text-xs text-destructive-text">
                  Valor inválido. Escreva assim: 10,50
                </p>
              )}
            </div>
            <PeopleFields
              viewerId={viewerId}
              people={people}
              guests={guests}
              payerId={payerId}
              onPickPayer={setPayerId}
              split={split}
              payerAlone={payerAlone}
            />
          </div>
        </fieldset>
        <div className="shrink-0 space-y-2 px-4 pt-1 pb-4">
          {status === "error" && errorMessage && (
            <p role="alert" className="text-sm text-destructive-text" data-testid="quick-split-error">
              {errorMessage}
            </p>
          )}
          {isUnknown && (
            <p role="status" className="text-sm text-muted-foreground" data-testid="quick-split-unknown">
              {UNKNOWN_OUTCOME_MESSAGE}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => void handleClose()} disabled={isDisabled}>
              Cancelar
            </Button>
            <Button
              className="flex-1"
              onClick={() =>
                onConfirm({
                  title,
                  totalCents,
                  payerId,
                  mode: draft.mode,
                  included: draft.included,
                  basisPointsById: draft.percent.shares,
                  centsById,
                })
              }
              disabled={!isValid || isDisabled}
              pending={isConfirming}
              pendingLabel="Dividindo…"
              done={isConfirmed}
              doneLabel="Dividido!"
              data-testid="quick-split-confirm"
            >
              Dividir conta
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
