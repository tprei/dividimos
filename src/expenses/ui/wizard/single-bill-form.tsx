"use client";

import { X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { todayIsoDate } from "@/expenses/ui/wizard/use-wizard-submit";
import { AmountQuickAdd } from "@/expenses/ui/division/amount-quick-add";
import { AmountField } from "@/expenses/ui/wizard/amount-field";
import { consumptionSeed } from "@/expenses/ui/wizard/division-state";
import type { GroupPlan } from "@/expenses/ui/wizard/use-group-resolution";
import {
  profileToUser,
  useGroupResolution,
} from "@/expenses/ui/wizard/use-group-resolution";
import { PayerSplit } from "@/expenses/ui/division/payer-split";
import { SplitEditor, type SplitPerson } from "@/expenses/ui/division/split-editor";
import { SplitSummary } from "@/expenses/ui/division/split-summary";
import { usePayerSplit } from "@/expenses/ui/division/use-payer-split";
import { useSplitDraft } from "@/expenses/ui/division/use-split-draft";
import { DetailsStep, initialStartProgress } from "@/expenses/ui/wizard/details-step";
import { SavePendingNotice } from "@/expenses/ui/wizard/save-pending-notice";
import { WizardFooter } from "@/expenses/ui/wizard/wizard-footer";
import { WizardSteps } from "@/expenses/ui/wizard/wizard-steps";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { ScrollHint } from "@/shared/ui/scroll-hint";
import { Button } from "@/shared/ui/button";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { effectiveGroupSelection, isDirectPair } from "@/expenses/domain/draft-group";
import { defaultGroupName, displayNames } from "@/people/domain/display-name";
import { useAppStore } from "@/store/app-store";
import { useBillStore } from "@/expenses/application/draft-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { useShallow } from "zustand/react/shallow";

const STEPS = ["Participantes", "Valor e divisão", "Quem pagou"] as const;

export interface SingleBillFormProps {
  me: Me;
  groups: GroupSnapshot[];
  initialGroupId: string | null;
  isDmMode: boolean;
  isEditing: boolean;
  hasContactPicker: boolean;
  onPickContacts: () => Promise<void>;
  /** Leaves the wizard; the page asks first when there is unsaved input. */
  onBack: () => void;
  submit: (planGroup: () => Promise<GroupPlan>) => Promise<boolean>;
  submitting: boolean;
  /** A create was sent and awaits confirmation: the form stays on its last step and only retries. */
  pendingSave?: boolean;
  onDiscardRequest?: () => void;
  conflictPanel?: ReactNode;
  submitBlockedReason?: string | null;
}

export function SingleBillForm({
  me,
  groups,
  initialGroupId,
  isDmMode,
  isEditing,
  hasContactPicker,
  onPickContacts,
  onBack,
  submit,
  submitting,
  pendingSave = false,
  onDiscardRequest,
  conflictPanel,
  submitBlockedReason,
}: SingleBillFormProps) {
  const store = useBillStore(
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
      splitBillEqually: state.splitBillEqually,
      splitBillByBasisPoints: state.splitBillByBasisPoints,
      splitBillByFixed: state.splitBillByFixed,
    })),
  );
  const [step, setStep] = useState(0);
  const visibleStep = pendingSave ? STEPS.length - 1 : step;
  const [startProgress, setStartProgress] = useState(() =>
    initialStartProgress(useBillStore.getState().expense?.title ?? ""),
  );
  const [amountValid, setAmountValid] = useState(true);
  const {
    groupSelection,
    createGroupName,
    createGroupEnabled,
    setCreateGroupName,
    setCreateGroupEnabled,
    handleGroupSelect,
    planGroup,
  } = useGroupResolution({ me, groups, initialGroupId, isDmMode });

  const totalCents = store.totalAmountInput || 0;
  const title = store.expense?.title ?? "";
  const groupsPending = useAppStore((s) => s.bootstrapStatus === "idle" || s.bootstrapStatus === "loading");
  const people = useMemo(
    () => [
      ...store.participants.map((participant) => ({
        id: participant.id,
        name: participant.name,
        handle: participant.handle,
        avatarUrl: participant.avatarUrl ?? null,
        isGuest: false,
      })),
      ...store.guests.map((guest) => ({
        id: guest.id,
        name: guest.name,
        handle: null,
        avatarUrl: null,
        isGuest: true,
      })),
    ],
    [store.guests, store.participants],
  );
  const peopleIds = useMemo(() => people.map((person) => person.id), [people]);
  const participantIds = useMemo(
    () => store.participants.map((participant) => participant.id),
    [store.participants],
  );
  const labels = displayNames(people, { style: "short", viewerId: me.id });
  const splitPeople: SplitPerson[] = people.map((person) => ({
    id: person.id,
    label: labels.get(person.id) ?? person.name,
    name: person.name,
    avatarUrl: person.avatarUrl,
    isGuest: person.isGuest,
  }));

  const consumption = useSplitDraft({
    peopleIds,
    totalCents,
    includeNewcomers: true,
    seed: () => consumptionSeed(useBillStore.getState().billSplits, peopleIds),
  });
  const consumed = consumption.draft;
  const consumedCents = consumption.centsById;
  const { splitBillEqually, splitBillByBasisPoints, splitBillByFixed } = store;
  useEffect(() => {
    if (totalCents <= 0 || consumed.included.length === 0) return;
    if (consumed.mode === "equal") {
      splitBillEqually([...consumed.included]);
    } else if (consumed.mode === "percent") {
      splitBillByBasisPoints(
        consumed.included.map((userId) => ({ userId, basisPoints: consumed.percent.shares[userId] })),
      );
    } else {
      splitBillByFixed(
        consumed.included.map((userId) => ({ userId, amountCents: consumed.fixed.shares[userId] })),
      );
    }
  }, [consumed, splitBillByBasisPoints, splitBillByFixed, splitBillEqually, totalCents]);

  const payers = usePayerSplit({
    participantIds,
    totalCents,
    initialPayers: () => useBillStore.getState().payers,
    fallbackId: me.id,
    actions: store,
  });

  const participantCount = people.length;
  const others = store.participants.filter((participant) => participant.id !== me.id);
  const otherUserIds = others.map((participant) => participant.id);
  const hasGuests = store.guests.length > 0;
  const dmEligible = isDirectPair({ otherUserIds, hasGuests });
  const groupValue = effectiveGroupSelection({ selection: groupSelection, dmForced: isDmMode, otherUserIds, hasGuests });
  const defaultGroupLabel = defaultGroupName(people.map((person) => person.name));
  // Before other people exist the default would just be the user's own name,
  // which is not what the group will be called once the bill is submitted.
  const createGroupFallback = participantCount > 1 ? defaultGroupLabel : "";
  const selectedGroup = groups.find((snapshot) => snapshot.group.id === groupSelection) ?? null;
  const inviteeNames = selectedGroup
    ? others
        .filter((participant) => !selectedGroup.members.some((member) => member.userId === participant.id))
        .map((participant) => labels.get(participant.id))
    : [];
  const paidTotal = store.payers.reduce((sum, payer) => sum + payer.amountCents, 0);
  const hasPayer = store.payers.length > 0 && paidTotal === totalCents;

  const stepBlocker = [
    !title.trim()
      ? "Falta o nome da conta."
      : participantCount < 2
        ? "Falta alguém pra dividir com você."
        : null,
    !amountValid
      ? "O valor da conta está inválido."
      : totalCents <= 0
        ? "Falta o valor da conta."
        : consumed.included.length === 0
          ? "Escolha quem consumiu."
          : null,
    submitBlockedReason ??
      (payers.draft.included.length === 0
        ? "Escolha quem pagou."
        : !hasPayer
          ? "O que foi pago não bate com o total."
          : null),
  ];
  const firstBlockedStep = stepBlocker.findIndex((reason) => reason !== null);
  const blocker = stepBlocker.slice(0, visibleStep + 1).find((reason) => reason !== null) ?? null;

  const goBack = () => {
    if (step > 0 && !pendingSave) setStep(step - 1);
    else onBack();
  };
  useBackHandler(true, goBack);

  const handleSubmit = useCallback(async () => {
    if (firstBlockedStep !== -1) return;
    await submit(() => planGroup(defaultGroupLabel));
  }, [defaultGroupLabel, firstBlockedStep, planGroup, submit]);

  const footerRef = useRef<HTMLDivElement | null>(null);
  const lastStep = visibleStep === STEPS.length - 1;

  return (
    <div className="mx-auto flex min-h-full max-w-lg flex-col pb-[env(safe-area-inset-bottom)] md:max-w-2xl">
      <ScreenHeader
        title={isEditing ? "Editar conta" : "Nova conta"}
        subtitle="Valor único"
        action={
          <Button variant="ghost" size="icon" aria-label="Fechar" onClick={onBack}>
            <X className="size-5" />
          </Button>
        }
      />
      <WizardSteps steps={STEPS} current={visibleStep} />
      {conflictPanel && <div className="px-4 pt-2">{conflictPanel}</div>}

      {visibleStep === 0 && (
        <DetailsStep
          title={title}
          onTitleChange={(nextTitle) => store.updateExpense({ title: nextTitle })}
          occurredOn={store.occurredOn ?? todayIsoDate()}
          onOccurredOnChange={store.setOccurredOn}
          group={
            isDmMode
              ? null
              : {
                  value: groupValue,
                  groups,
                  onSelect: handleGroupSelect,
                  createValue: createGroupName,
                  createFallback: createGroupFallback,
                  onCreateValueChange: setCreateGroupName,
                  createGroupEnabled,
                  onToggleCreateGroup: setCreateGroupEnabled,
                  dmEligible,
                }
          }
          participants={{
            me,
            participants: store.participants,
            guests: store.guests,
            selectedGroupId: selectedGroup?.group.id ?? null,
            groups,
            createGroup: { enabled: createGroupEnabled, name: createGroupName },
            onToggleCreateGroup: setCreateGroupEnabled,
            onCreateGroupName: setCreateGroupName,
            onSelectGroup: handleGroupSelect,
            onAddParticipant: (profile) => store.addParticipant(profileToUser(profile)),
            onRemoveParticipant: store.removeParticipant,
            onAddGuest: store.addGuest,
            onRemoveGuest: store.removeGuest,
            hasContactPicker,
            onPickContacts,
          }}
          note={
            inviteeNames.length > 0
              ? `${inviteeNames.join(", ")} ${inviteeNames.length > 1 ? "serão convidados" : "será convidado"} ao grupo.`
              : null
          }
          progress={startProgress}
          onProgressChange={setStartProgress}
          groupsPending={groupsPending}
        />
      )}

      {visibleStep === 1 && (
        <div className="space-y-4 px-4 py-3">
          <div className="space-y-2 split-typing:hidden">
            <AmountField
              valueCents={totalCents}
              onChangeCents={(cents) => store.updateExpense({ totalAmountInput: cents, totalAmount: cents })}
              onValidityChange={setAmountValid}
              autoFocus={!isEditing && totalCents === 0}
            />
            <AmountQuickAdd
              valueCents={totalCents}
              onChangeCents={(cents) => store.updateExpense({ totalAmountInput: cents, totalAmount: cents })}
            />
          </div>
          <section aria-labelledby="single-consumption" className="space-y-1.5">
            <h2 id="single-consumption" className="px-1 text-xs font-semibold text-muted-foreground">
              Quem consumiu
            </h2>
            <SplitEditor
              label="Quem consumiu"
              people={splitPeople}
              mode={consumed.mode}
              onModeChange={consumption.setMode}
              included={consumed.included}
              onToggle={consumption.toggle}
              basisPointsById={consumed.percent.shares}
              centsById={consumedCents}
              onShareChange={consumption.setShare}
              completable={consumption.completable}
              onComplete={consumption.complete}
              onSplitEvenly={consumption.canSplitEvenly ? consumption.splitEvenly : null}
              emptyText="Escolha quem consumiu."
              shareVerb="consumiu"
              remainderCents={consumption.remainderCents}
            />
          </section>
        </div>
      )}

      {visibleStep === 2 && (
        <div inert={pendingSave} className="space-y-4 px-4 py-3">
          <PayerSplit
            payers={splitPeople.filter((person) => !person.isGuest)}
            totalCents={totalCents}
            totalNote={null}
            hasGuests={store.guests.length > 0}
            mode={payers.draft.mode}
            onModeChange={payers.setMode}
            included={payers.draft.included}
            onToggle={payers.toggle}
            basisPointsById={payers.draft.percent.shares}
            centsById={payers.centsById}
            onShareChange={payers.setShare}
            completable={payers.completable}
            onComplete={payers.complete}
            onSplitEvenly={payers.canSplitEvenly ? payers.splitEvenly : null}
            remainderCents={payers.remainderCents}
          />
          <SplitSummary
            rows={splitPeople.map((person) => ({
              ...person,
              consumedCents: consumedCents[person.id] ?? 0,
              paidCents: payers.centsById[person.id] ?? 0,
            }))}
          />
        </div>
      )}

      <div ref={footerRef} className="mt-auto">
        {pendingSave ? <SavePendingNotice onDiscardRequest={onDiscardRequest} /> : null}
        {/* The start questions answer themselves; the footer waits for the people. */}
        {(visibleStep > 0 || startProgress.phase === "people") && (
          <WizardFooter
            onBack={visibleStep > 0 && !pendingSave ? goBack : null}
            onContinue={() => {
              if (lastStep) void handleSubmit();
              else setStep(step + 1);
            }}
            continueLabel={lastStep ? (isEditing ? "Salvar alterações" : "Salvar conta") : "Continuar"}
            disabled={blocker !== null}
            reason={blocker}
            loading={submitting}
          />
        )}
      </div>
      <ScrollHint targetRef={footerRef} />
    </div>
  );
}
