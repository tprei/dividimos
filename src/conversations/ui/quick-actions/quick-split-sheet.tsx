"use client";

import { useEffect, useState } from "react";
import { Receipt } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";
import type { DivisionMethod } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import type { QuickSplitForm } from "@/conversations/domain/quick-expense";
import {
  computeShares,
  fixedWarning,
  isValidSplit,
  percentageBasisPoints,
  percentageWarning,
  quickSplitParticipants,
} from "@/conversations/domain/quick-split-rules";
import { QuickSplitFields } from "@/conversations/ui/quick-actions/quick-split-fields";
import { QuickSplitPreview } from "@/conversations/ui/quick-actions/quick-split-preview";
import { QuickSplitFeedback } from "@/conversations/ui/quick-actions/quick-split-feedback";

export type QuickSplitStatus = "idle" | "confirming" | "confirmed" | "error" | "unknown";

export interface QuickSplitResult {
  title: string;
  amountCents: number;
  splitType: DivisionMethod;
  shares: Array<{ userId: string; shareAmountCents: number }>;
  payerId: string;
}

interface QuickSplitSheetProps {
  onClose: () => void;
  currentUserId: string;
  currentUserHandle?: string;
  counterparty: Person;
  onConfirm: (result: QuickSplitResult, form: QuickSplitForm) => void;
  status?: QuickSplitStatus;
  errorMessage?: string;
  /** Form the sheet was opened from while a send is pending or unknown; the form locks to it. */
  frozen?: QuickSplitForm;
}

export function QuickSplitSheet({
  onClose,
  currentUserId,
  currentUserHandle,
  counterparty,
  onConfirm,
  status = "idle",
  errorMessage,
  frozen,
}: QuickSplitSheetProps) {
  const [title, setTitle] = useState(frozen?.title ?? "");
  const [totalCents, setTotalCents] = useState(frozen?.totalCents ?? 0);
  const [isAmountValid, setIsAmountValid] = useState(true);
  const [splitMethod, setSplitMethod] = useState<DivisionMethod>(frozen?.splitMethod ?? "equal");
  const [myPercentage, setMyPercentage] = useState(frozen?.myPercentage ?? "50");
  const [myFixedCents, setMyFixedCents] = useState(frozen?.myFixedCents ?? 0);
  const [payerId, setPayerId] = useState<string>(frozen?.payerId ?? currentUserId);

  const participants = quickSplitParticipants(currentUserId, currentUserHandle, counterparty);

  const isConfirming = status === "confirming";
  const isConfirmed = status === "confirmed";
  const isDisabled = isConfirming || isConfirmed;
  const isUnknown = status === "unknown";
  const isLocked = isDisabled || isUnknown;
  const { confirm, confirmation } = useConfirmation();
  const dirty = !isConfirmed && (title.trim().length > 0 || totalCents > 0);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const basisPoints = percentageBasisPoints(splitMethod, myPercentage);
  const shares = computeShares({
    totalCents,
    splitMethod,
    participants,
    percentageBasisPoints: basisPoints,
    myFixedCents,
    currentUserId,
    counterpartyId: counterparty.id,
  });
  const myShareCents = shares?.find((s) => s.userId === currentUserId)?.shareAmountCents ?? 0;
  const otherShareCents = shares?.find((s) => s.userId === counterparty.id)?.shareAmountCents ?? 0;
  const isValid = isValidSplit({ title, totalCents, shares, isAmountValid });
  const percentWarning = percentageWarning(splitMethod, basisPoints, myPercentage);
  const overTotalWarning = fixedWarning(splitMethod, totalCents, myFixedCents);

  const handleConfirm = () => {
    if (!isValid || !shares) return;
    const form: QuickSplitForm = { title, totalCents, splitMethod, myPercentage, myFixedCents, payerId };
    onConfirm(
      {
        title: title.trim(),
        amountCents: totalCents,
        splitType: splitMethod,
        shares,
        payerId,
      },
      form,
    );
  };

  const handleClose = async () => {
    if (isDisabled) return;
    if (dirty && !isUnknown && !(await confirm(discardChoice("Descartar esta conta?")))) return;
    onClose();
  };

  return (
    <Dialog open dismissable={!isDisabled} onOpenChange={(next) => { if (!next) void handleClose(); }}>
      {confirmation}
      <DialogContent showCloseButton={false} data-testid="quick-split-sheet">
        <DialogTitle>Dividir conta</DialogTitle>
        <div className="min-h-0 overflow-y-auto">

          <div className="space-y-4">
            <QuickSplitFields
              title={title}
              onTitleChange={setTitle}
              totalCents={totalCents}
              onTotalCentsChange={setTotalCents}
              onAmountValidityChange={setIsAmountValid}
              isAmountValid={isAmountValid}
              payerId={payerId}
              currentUserId={currentUserId}
              counterpartyId={counterparty.id}
              onPayerChange={setPayerId}
              splitMethod={splitMethod}
              onSplitMethodChange={setSplitMethod}
              isLocked={isLocked}
              participants={participants}
            />

            {(totalCents > 0 || !isAmountValid) && (
              <QuickSplitPreview
                splitMethod={splitMethod}
                totalCents={totalCents}
                shares={shares}
                isAmountValid={isAmountValid}
                isLocked={isLocked}
                participants={participants}
                myPercentage={myPercentage}
                onMyPercentageChange={setMyPercentage}
                myFixedCents={myFixedCents}
                onMyFixedCentsChange={setMyFixedCents}
                percentageBasisPoints={basisPoints}
                percentageWarning={percentWarning}
                fixedWarning={overTotalWarning}
              />
            )}

            <QuickSplitFeedback
              status={status}
              errorMessage={errorMessage}
              isUnknown={isUnknown}
              shares={shares}
              payerId={payerId}
              currentUserId={currentUserId}
              counterparty={counterparty}
              myShareCents={myShareCents}
              otherShareCents={otherShareCents}
            />

            <div className="flex gap-2 pt-1">
              <Button
                variant="ghost"
                className="flex-1"
                onClick={() => void handleClose()}
                disabled={isDisabled}
              >
                Cancelar
              </Button>
              <Button
                className="flex-1 gap-2"
                onClick={handleConfirm}
                disabled={!isValid || isDisabled}
                pending={isConfirming}
                pendingLabel="Dividindo…"
                done={isConfirmed}
                doneLabel="Dividido!"
                data-testid="quick-split-confirm"
              >
                <Receipt className="mr-1.5 h-4 w-4" />
                Dividir conta
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
