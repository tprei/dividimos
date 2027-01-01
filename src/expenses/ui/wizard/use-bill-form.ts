"use client";

import { useShallow } from "zustand/react/shallow";
import { useDraftStore } from "@/expenses/application/draft-store";
import { unassignedItemCount } from "@/expenses/domain/bill-people";
import { billBlocker } from "@/expenses/domain/bill-progress";
import { peopleWithItems } from "@/expenses/domain/division";
import { hasUnreadTotal } from "@/expenses/domain/expense-draft";
import { itemsTotalCents, serviceFeeCentsOf } from "@/expenses/domain/expense-total";
import type { AwaitedGuests } from "@/expenses/domain/group-people";
import { usePayerSplit } from "@/expenses/ui/division/use-payer-split";
import { useBillPeople } from "@/expenses/ui/wizard/use-bill-people";
import { useConsumptionSplit } from "@/expenses/ui/wizard/use-consumption-split";
import { useItemizedInputs } from "@/expenses/ui/wizard/use-itemized-inputs";
import { todayIsoDate } from "@/shared/kernel/dates";
import { parseDiscountCents } from "@/shared/kernel/discount";

const AWAITED_TEXT: Record<AwaitedGuests, string> = {
  reading: "Carregando as pessoas…",
  failed: "Não deu pra carregar os convidados",
};

function useBillDraft() {
  return useDraftStore(
    useShallow((state) => ({
      expense: state.expense,
      totalAmountInput: state.totalAmountInput,
      occurredOn: state.occurredOn,
      participants: state.participants,
      guests: state.guests,
      items: state.items,
      splits: state.splits,
      payers: state.payers,
      groupPick: state.groupPick,
      createGroupName: state.createGroupName,
      updateExpense: state.updateExpense,
      setOccurredOn: state.setOccurredOn,
      addParticipant: state.addParticipant,
      removeParticipant: state.removeParticipant,
      addGuest: state.addGuest,
      addGroupGuest: state.addGroupGuest,
      stopAwaitingGuests: state.stopAwaitingGuests,
      removeGuest: state.removeGuest,
      addItem: state.addItem,
      updateItem: state.updateItem,
      removeItem: state.removeItem,
      setItemDivision: state.setItemDivision,
      unassignItem: state.unassignItem,
      assignItemsEqually: state.assignItemsEqually,
      setPayerFull: state.setPayerFull,
      splitPaymentEqually: state.splitPaymentEqually,
      setPayerAmount: state.setPayerAmount,
      removePayerEntry: state.removePayerEntry,
      getGrandTotal: state.getGrandTotal,
      getParticipantTotal: state.getParticipantTotal,
    })),
  );
}

/**
 * The bill as it is being filled in: the draft, how it is divided, who paid and what still
 * keeps it from being saved. It stays mounted across the screens, so going back loses nothing.
 */
export function useBillForm({
  meId,
  outsideReason,
  awaitedGuests,
}: {
  meId: string;
  outsideReason: string | null;
  /** The group's guests are not known yet, so neither is how many people there are. */
  awaitedGuests: AwaitedGuests | null;
}) {
  const store = useBillDraft();
  const itemized = store.expense?.expenseType === "itemized";
  const amountValid = !hasUnreadTotal(store.expense);
  const totalCents = store.getGrandTotal();
  const title = store.expense?.title ?? "";
  const people = useBillPeople(meId, store.participants, store.guests);
  const itemInputs = useItemizedInputs(store);
  const consumption = useConsumptionSplit(people.peopleIds, totalCents, !itemized);
  const payers = usePayerSplit({
    participantIds: people.participantIds,
    totalCents,
    initialPayers: () => useDraftStore.getState().payers,
    fallbackId: meId,
    actions: store,
  });

  const shareOf = (id: string) => (itemized ? store.getParticipantTotal(id) : (consumption.centsById[id] ?? 0));
  const paidBy = (id: string) => payers.centsById[id] ?? 0;
  const mineCents = shareOf(meId);
  const eating = peopleWithItems(store.splits);
  const involvedIds = people.peopleIds.filter((id) => eating.has(id) || shareOf(id) > 0 || paidBy(id) > 0);
  const unassignedCount = itemized ? unassignedItemCount(store.items, store.splits, new Set(people.peopleIds)) : 0;
  const paidTotal = store.payers.reduce((sum, payer) => sum + payer.amountCents, 0);
  const itemsCents = itemsTotalCents(store.items);
  const discountCents = store.expense?.discountCents ?? 0;

  return {
    store,
    title,
    occurredOn: store.occurredOn ?? todayIsoDate(),
    itemized,
    totalCents,
    serviceFeeCents: serviceFeeCentsOf(itemsCents, store.expense?.serviceFeeBasisPoints ?? 0),
    fixedFees: store.expense?.fixedFees ?? 0,
    discountCents,
    amountValid,
    people,
    itemInputs,
    consumption,
    payers,
    shareOf,
    mineCents,
    involvedIds,
    unassignedCount,
    awaitedGuests,
    /** Above zero when I get money back, below when I owe. */
    netCents: paidBy(meId) - mineCents,
    blocker: billBlocker({
      outsideReason: outsideReason ?? (awaitedGuests && AWAITED_TEXT[awaitedGuests]),
      title,
      amountValid,
      totalCents,
      items: itemized
        ? {
            count: store.items.length,
            invalidCount: itemInputs.invalidAmountIds.length,
            serviceFeeValid: !itemInputs.serviceFeeInvalid,
            discountFits: parseDiscountCents(discountCents, itemsCents).ok,
            unassignedCount,
          }
        : null,
      peopleCount: people.peopleIds.length,
      consumerCount: consumption.draft.included.length,
      payerCount: payers.draft.included.length,
      paidInFull: store.payers.length > 0 && paidTotal === totalCents,
      involvedCount: involvedIds.length,
    }),
  };
}

export type BillForm = ReturnType<typeof useBillForm>;
