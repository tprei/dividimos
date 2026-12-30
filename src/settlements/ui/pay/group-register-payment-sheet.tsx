"use client";

import { useRef } from "react";
import { displayNames, firstNameOf } from "@/people/domain/display-name";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";
import { GroupPaymentBody } from "./group-payment-body";
import { GroupPaymentFooter } from "./group-payment-footer";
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
  });

  const [fromId, toUserId] = payerIsSelf ? [currentUser?.id, counterparty?.id] : [counterparty?.id, currentUser?.id];
  useLandedPayment((landed) => {
    if (landed.groupId === groupId && landed.fromId === fromId && landed.toUserId === toUserId) onDismiss();
  });

  const isConfirming = status === "confirming";
  const refused = guestReceipt?.refused === true;
  const blocked = refused || guestReceipt?.unread === true;
  const pairDebtCents = guestReceipt?.amountCents
    ?? (counterparty ? (payerIsSelf ? counterparty.owedByMeCents : counterparty.owedToMeCents) : 0);
  const amount = useGroupPaymentAmount({
    liveDebtCents: pairDebtCents,
    overpayLimitCents: guestReceipt?.groupDebtCents ?? null,
    refused,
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

        <GroupPaymentBody
          guest={guest}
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
            // The overpay override belongs to the pair, not the sheet.
            setOverpaying(false);
            startOver();
            pickCounterparty(member);
          }}
          onPickDirection={(next) => {
            // Without a limit the number is the person's own; with one it belongs to the debt that just changed.
            if (!uncapped) startOver();
            pickDirection(next);
          }}
        />

        <GroupPaymentFooter
          guest={guest}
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
      </DialogContent>
    </Dialog>
  );
}
