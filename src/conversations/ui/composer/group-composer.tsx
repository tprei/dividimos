"use client";

import { Banknote } from "lucide-react";
import { useMemo } from "react";
import { ChatInput } from "@/conversations/ui/composer/chat-input";
import { QuickExpenseForms, quickExpenseItems } from "@/conversations/ui/quick-actions/quick-expense-forms";
import { useQuickExpenses } from "@/conversations/ui/quick-actions/use-quick-expenses";
import { useGroupChatActions } from "@/conversations/ui/thread/use-group-chat-actions";
import { useGroupPayment } from "@/conversations/ui/thread/use-group-payment";
import { peopleOfGroup } from "@/expenses/domain/group-people";
import type { DebtRow } from "@/groups/domain/debts";
import type { GroupSnapshot } from "@/groups/domain/group";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import type { Me } from "@/people/domain/person";
import { paymentCounterpartiesOf } from "@/settlements/domain/payment-pair";
import { GroupRegisterPaymentSheet } from "@/settlements/ui/pay/group-register-payment-sheet";

export interface GroupComposerProps {
  me: Me;
  group: GroupSnapshot;
  debts: readonly DebtRow[];
  /** The group's keyring is locked here, so the composer only sends messages. */
  locked: boolean;
  /** The balances are known, so a payment can start from what is owed. */
  moneyReady: boolean;
}

/** A group's message field, with its bills and payments behind the plus. */
export function GroupComposer({ me, group, debts, locked, moneyReady }: GroupComposerProps) {
  const groupId = group.group.id;
  const others = useMemo(
    () => otherAcceptedMembers(group.members, me.id).map(({ user }) => user),
    [group.members, me.id],
  );
  const { handleSend, handleSendError } = useGroupChatActions(groupId);
  const { members, guests, lastBillPeople } = group;
  const company = useMemo(
    () => peopleOfGroup({ members, guests, lastBillPeople }, me),
    [members, guests, lastBillPeople, me],
  );
  const quick = useQuickExpenses({ me, groupId, others, company });
  const payment = useGroupPayment({ groupId, me });
  const spends = !locked && others.length > 0;
  const pays = spends && moneyReady;

  return (
    <>
      {spends && <QuickExpenseForms quick={quick} />}
      {spends && payment.paymentOpen && (
        <GroupRegisterPaymentSheet
          groupId={groupId}
          currentUser={me}
          counterparties={paymentCounterpartiesOf(others, debts)}
          onConfirm={payment.handleRegisterPayment}
          onDismiss={() => {
            if (payment.paymentStatus !== "confirming") payment.setPaymentOpen(false);
          }}
          onLeavePending={() => payment.setPaymentOpen(false)}
          status={payment.paymentStatus}
          errorMessage={payment.paymentError}
        />
      )}
      <ChatInput
        key={groupId}
        groupId={groupId}
        onSend={handleSend}
        onError={handleSendError}
        menu={
          spends
            ? [
                ...quickExpenseItems(quick),
                ...(pays
                  ? [
                      {
                        label: "Registrar pagamento",
                        icon: Banknote,
                        disabled: payment.paymentStatus === "confirming",
                        onSelect: payment.openPayment,
                      },
                    ]
                  : []),
              ]
            : undefined
        }
      />
    </>
  );
}
