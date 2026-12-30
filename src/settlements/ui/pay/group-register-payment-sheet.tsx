"use client";

import { useMemo, useRef } from "react";
import { displayNames, firstNameOf } from "@/people/domain/display-name";
import { unansweredPayment } from "@/settlements/application/landed-payments";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { Dialog, DialogContent } from "@/shared/ui/dialog";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";
import { GroupPaymentBody } from "./group-payment-body";
import { GroupPaymentFooter } from "./group-payment-footer";
import { GroupPaymentHeader } from "./group-payment-header";
import { PaymentRegistered } from "./payment-outcome";
import { PaymentProof } from "./payment-proof";
import { usePendingOperation } from "./pending-operation";
import { useGroupPaymentAmount } from "./use-group-payment-amount";
import { useGroupPaymentCounterparty } from "./use-group-payment-counterparty";
import { useLandedPayment } from "./use-landed-payment";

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
  /** Everything the guest owes in the group, the most they can pay. */
  groupDebtCents: number;
  /** The balance cannot be read: nothing can be sent yet, and what was chosen stays. */
  unread: boolean;
  refused: boolean;
}

/** The comprovante that brought the person here. It comes with who sent the Pix, so the sheet does not ask again. */
export interface GroupPaymentProof {
  url: string;
  me: GroupPaymentPerson;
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
      groupId: string;
      currentUser: GroupPaymentPerson;
      counterparties: GroupPaymentCounterparty[];
      initialPayerIsSelf?: boolean;
    }
  | {
      guestReceipt: GroupGuestReceipt;
      groupId?: never;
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
  proof?: GroupPaymentProof;
  /** What was just stored, for a sheet that says so before it closes. */
  registeredCents?: number;
  /** A payment with a lost answer turned out to be stored. Without this the sheet just closes. */
  onLanded?: (cents: number) => void;
};

const NO_COUNTERPARTIES: GroupPaymentCounterparty[] = [];

export function GroupRegisterPaymentSheet({
  guestReceipt,
  groupId,
  currentUser,
  counterparties = NO_COUNTERPARTIES,
  initialPayerIsSelf = true,
  onConfirm,
  onDismiss,
  onLeavePending,
  status = "idle",
  errorMessage,
  proof,
  registeredCents,
  onLanded,
}: GroupRegisterPaymentSheetProps) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const people = currentUser ? [currentUser, ...counterparties] : counterparties;
  const names = displayNames(people, { style: "full", viewerId: currentUser?.id });
  const shortNames = displayNames(people, { style: "short", viewerId: currentUser?.id });

  const guest = guestReceipt !== undefined;
  const { counterparty, payerIsSelf, pickCounterparty, pickDirection } = useGroupPaymentCounterparty({
    counterparties,
    guest,
    initialPayerIsSelf,
    payerKnown: proof !== undefined,
  });

  const [fromId, toUserId] = payerIsSelf ? [currentUser?.id, counterparty?.id] : [counterparty?.id, currentUser?.id];
  useLandedPayment((landed) => {
    if (landed.groupId !== groupId || landed.fromId !== fromId || landed.toUserId !== toUserId) return;
    if (onLanded) onLanded(landed.amountCents);
    else onDismiss();
  });

  const unanswered = useMemo(
    () => (groupId && fromId && toUserId ? unansweredPayment({ groupId, fromId, toUserId }) : null),
    [groupId, fromId, toUserId],
  );

  const isConfirming = status === "confirming";
  const registered = registeredCents !== undefined;
  const refused = guestReceipt?.refused === true;
  const blocked = refused || guestReceipt?.unread === true;
  const pairDebtCents = guestReceipt?.amountCents
    ?? (counterparty ? (payerIsSelf ? counterparty.owedByMeCents : counterparty.owedToMeCents) : 0);
  const amount = useGroupPaymentAmount({
    liveDebtCents: pairDebtCents,
    overpayLimitCents: guestReceipt?.groupDebtCents ?? null,
    unanswered,
    refused: refused || registered,
    confirming: isConfirming,
  });
  const { debtCents, amountCents, amountValid, overpaying, uncapped, hasDraft, startOver, setOverpaying } = amount;

  const { confirm, confirmation } = useConfirmation();
  const { showPending, guardedDismiss } = usePendingOperation(status, async () => {
    if (hasDraft && !(await confirm(discardChoice("Descartar este pagamento?")))) return;
    onDismiss();
  });

  const otherId = guestReceipt?.id ?? counterparty?.id;
  const otherName = guestReceipt?.name ?? (counterparty ? (names.get(counterparty.id) ?? counterparty.name) : "");
  const otherShortName = guestReceipt
    ? firstNameOf(guestReceipt.name)
    : counterparty ? (shortNames.get(counterparty.id) ?? counterparty.name) : "";
  const formDisabled = isConfirming || blocked;
  const isDisabled = formDisabled || amountCents <= 0 || !amountValid || !otherId;
  const choosesPerson = counterparties.length > 1;

  let overpayLabel: string | null;
  if (overpaying) overpayLabel = pairDebtCents > 0 ? `Voltar pra dívida de ${formatBRL(pairDebtCents)}` : "Cancelar";
  else if (guestReceipt && guestReceipt.groupDebtCents <= pairDebtCents) overpayLabel = null;
  else if (debtCents === 0) overpayLabel = "Registrar pagamento mesmo assim";
  else overpayLabel = payerIsSelf ? "Paguei a mais" : "Recebi a mais";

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
        showCloseButton={!isConfirming && !registered}
        className="gap-0 overflow-hidden p-0"
      >
        {registeredCents !== undefined ? (
          <PaymentRegistered cents={registeredCents} name={otherName} received={!payerIsSelf} onClose={onDismiss} />
        ) : (
          <>
            <GroupPaymentHeader
              titleRef={titleRef}
              person={choosesPerson ? undefined : guestReceipt ?? counterparty}
              name={otherName}
              guest={guest}
              proof={proof}
              payerIsSelf={payerIsSelf}
            />
            {proof && <PaymentProof url={proof.url} />}

            <GroupPaymentBody
              guest={guest}
              asksWhoPaid={!guest && proof === undefined}
              refused={blocked}
              counterparties={counterparties}
              counterparty={counterparty}
              otherId={otherId}
              otherShortName={otherShortName}
              payerIsSelf={payerIsSelf}
              names={names}
              shortNames={shortNames}
              amount={amount}
              status={status}
              errorMessage={errorMessage}
              onPickCounterparty={(member) => {
                if (member.id === counterparty?.id) return;
                haptics.selectionChanged();
                amount.startWithOtherPerson();
                pickCounterparty(member);
              }}
              onPickDirection={(next) => {
                // Without a limit the number is the person's own; with one it belongs to the debt that just changed.
                if (!uncapped) startOver();
                pickDirection(next);
              }}
            />

            <GroupPaymentFooter
              inConversation={!guest && proof === undefined}
              showPending={showPending}
              isConfirming={isConfirming}
              amountCents={amountCents}
              isDisabled={isDisabled}
              overpayLabel={formDisabled ? null : overpayLabel}
              onToggleOverpaying={() => {
                startOver();
                setOverpaying(!overpaying);
              }}
              onConfirm={() => {
                if (!otherId || isDisabled) return;
                amount.keepSent();
                onConfirm({ counterpartyId: otherId, payerIsSelf, amountCents, allowOverpay: overpaying });
              }}
              onLeavePending={onLeavePending}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
