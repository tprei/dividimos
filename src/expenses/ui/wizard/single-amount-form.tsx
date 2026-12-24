"use client";

import { X } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { inviteNote } from "@/expenses/domain/bill-people";
import { SINGLE_AMOUNT_STEPS } from "@/expenses/domain/single-amount-steps";
import { PayerSplit } from "@/expenses/ui/division/payer-split";
import { SplitSummary } from "@/expenses/ui/division/split-summary";
import { DetailsStep } from "@/expenses/ui/wizard/details-step";
import { payerSplitProps } from "@/expenses/ui/wizard/payer-split-props";
import { SavePendingNotice } from "@/expenses/ui/wizard/save-pending-notice";
import { SingleAmountStep } from "@/expenses/ui/wizard/single-amount-step";
import type { GroupPlan } from "@/expenses/ui/wizard/use-group-resolution";
import { useSingleAmountForm } from "@/expenses/ui/wizard/use-single-amount-form";
import { todayIsoDate } from "@/expenses/ui/wizard/use-wizard-submit";
import { WizardFooter } from "@/expenses/ui/wizard/wizard-footer";
import { WizardSteps } from "@/expenses/ui/wizard/wizard-steps";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { Button } from "@/shared/ui/button";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { ScrollHint } from "@/shared/ui/scroll-hint";
import { useAppStore } from "@/store/app-store";

export interface SingleAmountFormProps {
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

export function SingleAmountForm(props: SingleAmountFormProps) {
  const {
    me,
    groups,
    isDmMode,
    isEditing,
    hasContactPicker,
    onPickContacts,
    onBack,
    submitting,
    pendingSave = false,
    onDiscardRequest,
    conflictPanel,
  } = props;
  const {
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
    goOn,
  } = useSingleAmountForm(props);
  const groupsPending = useAppStore((s) => s.bootstrapStatus === "idle" || s.bootstrapStatus === "loading");
  const footerRef = useRef<HTMLDivElement | null>(null);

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
      <WizardSteps steps={SINGLE_AMOUNT_STEPS} current={visibleStep} />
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
                  onSelect: group.handleGroupSelect,
                  createValue: group.createGroupName,
                  createFallback: people.createGroupFallback,
                  onCreateValueChange: group.setCreateGroupName,
                  createGroupEnabled: group.createGroupEnabled,
                  onToggleCreateGroup: group.setCreateGroupEnabled,
                  dmEligible: people.dmEligible,
                }
          }
          participants={{
            me,
            participants: store.participants,
            guests: store.guests,
            selectedGroupId: selectedGroup?.group.id ?? null,
            groups,
            createGroup: { enabled: group.createGroupEnabled, name: group.createGroupName },
            onToggleCreateGroup: group.setCreateGroupEnabled,
            onCreateGroupName: group.setCreateGroupName,
            onSelectGroup: group.handleGroupSelect,
            onAddParticipant: (profile) => store.addParticipant(profile),
            onRemoveParticipant: store.removeParticipant,
            onAddGuest: store.addGuest,
            onRemoveGuest: store.removeGuest,
            hasContactPicker,
            onPickContacts,
          }}
          note={inviteNote(selectedGroup, people.others, people.labels)}
          progress={startProgress}
          onProgressChange={setStartProgress}
          groupsPending={groupsPending}
        />
      )}

      {visibleStep === 1 && (
        <SingleAmountStep
          totalCents={totalCents}
          onChangeCents={(cents) => store.updateExpense({ totalAmountInput: cents, totalAmount: cents })}
          onValidityChange={setAmountValid}
          autoFocus={!isEditing}
          people={people.splitPeople}
          consumption={consumption}
        />
      )}

      {visibleStep === 2 && (
        <div inert={pendingSave} className="space-y-4 px-4 py-3">
          <PayerSplit
            {...payerSplitProps(payers, people.splitPeople)}
            totalCents={totalCents}
            totalNote={null}
            hasGuests={people.hasGuests}
          />
          <SplitSummary
            rows={people.splitPeople.map((person) => ({
              ...person,
              consumedCents: consumption.centsById[person.id] ?? 0,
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
            onContinue={goOn}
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
