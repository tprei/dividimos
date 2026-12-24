"use client";

import { useRef } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";
import { usePendingOperation } from "./pending-operation";
import { GroupPaymentBody } from "./group-payment-body";
import { GroupPaymentFooter } from "./group-payment-footer";
import { useGroupPaymentAmount } from "./use-group-payment-amount";
import { useGroupPaymentCounterparty } from "./use-group-payment-counterparty";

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

export interface GroupGuestReceipt {
  id: string;
  name: string;
  amountCents: number;
  refused: boolean;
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
      guestReceipt: GroupGuestReceipt;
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
  const titleRef = useRef<HTMLHeadingElement>(null);

  const counterpartyState = useGroupPaymentCounterparty({ counterparties, guestReceipt, initialPayerIsSelf });
  const { counterparty, payerIsSelf, allowOverpay } = counterpartyState;

  const guestRefused = guestReceipt?.refused === true;
  const capCents = guestReceipt?.amountCents ?? (
    counterparty ? (payerIsSelf ? counterparty.owedByMeCents : counterparty.owedToMeCents) : 0
  );
  const capped = guestRefused || !allowOverpay;

  const amountState = useGroupPaymentAmount({ guestReceipt, capCents, capped });
  const { amountCents, amountValid, guestDraft } = amountState;

  const { confirm, confirmation } = useConfirmation();

  const { showPending, guardedDismiss } = usePendingOperation(status, async () => {
    if (guestReceipt?.refused) {
      onDismiss();
      return;
    }
    if ((amountCents > 0 || guestDraft) && !(await confirm(discardChoice("Descartar este pagamento?")))) return;
    onDismiss();
  });

  const isConfirming = status === "confirming";
  const formDisabled = isConfirming || guestRefused;
  const counterpartyId = guestReceipt?.id ?? counterparty?.id;
  const isDisabled = formDisabled || amountCents <= 0 || !amountValid || !counterpartyId;

  const handleConfirm = () => {
    if (!counterpartyId || isDisabled) return;
    onConfirm({ counterpartyId, payerIsSelf, amountCents, allowOverpay });
  };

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
        initialFocus={guestReceipt ? titleRef : undefined}
        showCloseButton={!guestReceipt || !isConfirming}
        className="gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="shrink-0 px-4 pt-4 pb-1">
          <DialogTitle ref={titleRef} tabIndex={guestReceipt ? -1 : undefined} className="text-base">
            {guestReceipt ? "Registrar recebimento" : "Registrar pagamento"}
          </DialogTitle>
        </DialogHeader>

        <GroupPaymentBody
          guestReceipt={guestReceipt}
          currentUser={currentUser}
          counterparties={counterparties}
          counterpartyState={counterpartyState}
          amountState={amountState}
          capCents={capCents}
          capped={capped}
          status={status}
          errorMessage={errorMessage}
        />

        <GroupPaymentFooter
          guest={Boolean(guestReceipt)}
          showPending={showPending}
          isConfirming={isConfirming}
          amountCents={amountCents}
          isDisabled={isDisabled}
          onConfirm={handleConfirm}
          onLeavePending={onLeavePending}
        />
      </DialogContent>
    </Dialog>
  );
}
