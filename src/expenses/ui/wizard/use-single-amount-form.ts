"use client";

import { useCallback, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useDraftStore } from "@/expenses/application/draft-store";
import { effectiveGroupSelection } from "@/expenses/domain/draft-group";
import { SINGLE_AMOUNT_STEPS, singleAmountBlockers } from "@/expenses/domain/single-amount-steps";
import { usePayerSplit } from "@/expenses/ui/division/use-payer-split";
import { initialStartProgress } from "@/expenses/ui/wizard/details-step";
import type { SingleAmountFormProps } from "@/expenses/ui/wizard/single-amount-form";
import { useBillPeople } from "@/expenses/ui/wizard/use-bill-people";
import { useConsumptionSplit } from "@/expenses/ui/wizard/use-consumption-split";
import { useGroupResolution } from "@/expenses/ui/wizard/use-group-resolution";
import { useBackHandler } from "@/shared/device/use-back-handler";

type SingleAmountFormInput = Pick<
  SingleAmountFormProps,
  "me" | "groups" | "initialGroupId" | "isDmMode" | "onBack" | "submit" | "pendingSave" | "submitBlockedReason"
>;

function useSingleAmountDraft() {
  return useDraftStore(
    useShallow((state) => ({
      expense: state.expense,
      totalAmountInput: state.totalAmountInput,
      occurredOn: state.occurredOn,
      participants: state.participants,
      guests: state.guests,
      payers: state.payers,
      updateExpense: state.updateExpense,
      setOccurredOn: state.setOccurredOn,
      addParticipant: state.addParticipant,
      removeParticipant: state.removeParticipant,
      addGuest: state.addGuest,
      removeGuest: state.removeGuest,
      setPayerFull: state.setPayerFull,
      splitPaymentEqually: state.splitPaymentEqually,
      setPayerAmount: state.setPayerAmount,
      removePayerEntry: state.removePayerEntry,
    })),
  );
}

export function useSingleAmountForm({
  me,
  groups,
  initialGroupId,
  isDmMode,
  onBack,
  submit,
  pendingSave = false,
  submitBlockedReason,
}: SingleAmountFormInput) {
  const store = useSingleAmountDraft();
  const [step, setStep] = useState(0);
  const visibleStep = pendingSave ? SINGLE_AMOUNT_STEPS.length - 1 : step;
  const [startProgress, setStartProgress] = useState(() =>
    initialStartProgress(useDraftStore.getState().expense?.title ?? ""),
  );
  const [amountValid, setAmountValid] = useState(true);
  const group = useGroupResolution({ me, groups, initialGroupId, isDmMode });

  const totalCents = store.totalAmountInput || 0;
  const title = store.expense?.title ?? "";
  const people = useBillPeople(me.id, store.participants, store.guests);
  const { hasGuests, otherUserIds } = people;
  const consumption = useConsumptionSplit(people.peopleIds, totalCents);
  const payers = usePayerSplit({
    participantIds: people.participantIds,
    totalCents,
    initialPayers: () => useDraftStore.getState().payers,
    fallbackId: me.id,
    actions: store,
  });

  const groupValue = effectiveGroupSelection({ selection: group.groupSelection, dmForced: isDmMode, otherUserIds, hasGuests });
  const selectedGroup = groups.find((snapshot) => snapshot.group.id === group.groupSelection) ?? null;
  const paidTotal = store.payers.reduce((sum, payer) => sum + payer.amountCents, 0);

  const stepBlocker = singleAmountBlockers({
    title,
    peopleCount: people.peopleIds.length,
    amountValid,
    totalCents,
    consumerCount: consumption.draft.included.length,
    payerCount: payers.draft.included.length,
    paidInFull: store.payers.length > 0 && paidTotal === totalCents,
    submitBlockedReason,
  });
  const firstBlockedStep = stepBlocker.findIndex((reason) => reason !== null);
  const blocker = stepBlocker.slice(0, visibleStep + 1).find((reason) => reason !== null) ?? null;

  const goBack = () => {
    if (step > 0 && !pendingSave) setStep(step - 1);
    else onBack();
  };
  useBackHandler(true, goBack);

  const { planGroup } = group;
  const { defaultGroupLabel } = people;
  const save = useCallback(async () => {
    if (firstBlockedStep !== -1) return;
    await submit(() => planGroup(defaultGroupLabel));
  }, [defaultGroupLabel, firstBlockedStep, planGroup, submit]);

  const lastStep = visibleStep === SINGLE_AMOUNT_STEPS.length - 1;
  return {
    store,
    title,
    totalCents,
    setAmountValid,
    startProgress,
    setStartProgress,
    group,
    groupValue,
    selectedGroup,
    people,
    consumption,
    payers,
    visibleStep,
    lastStep,
    blocker,
    goBack,
    goOn: () => {
      if (lastStep) void save();
      else setStep(step + 1);
    },
  };
}
