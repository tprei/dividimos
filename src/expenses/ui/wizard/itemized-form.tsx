"use client";

import { X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useDraftStore } from "@/expenses/application/draft-store";
import { inviteNote, unassignedItemCents } from "@/expenses/domain/bill-people";
import { effectiveGroupSelection } from "@/expenses/domain/draft-group";
import { itemsTotalCents, serviceFeeCentsOf } from "@/expenses/domain/expense-total";
import { usePayerSplit } from "@/expenses/ui/division/use-payer-split";
import { initialStartProgress } from "@/expenses/ui/wizard/details-step";
import { ITEMIZED_SECTIONS, ItemizedWorkspace } from "@/expenses/ui/wizard/itemized-workspace";
import { payerSplitProps } from "@/expenses/ui/wizard/payer-split-props";
import { useBillPeople } from "@/expenses/ui/wizard/use-bill-people";
import { useItemizedDraft, useItemizedInputs } from "@/expenses/ui/wizard/use-itemized-draft";
import { todayIsoDate } from "@/expenses/ui/wizard/use-wizard-submit";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me, Person } from "@/people/domain/person";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { Button } from "@/shared/ui/button";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { useAppStore } from "@/store/app-store";

export type ItemizedSectionKey = "account" | "items" | "split" | "payment";

export interface ItemizedFormProps {
  me: Me;
  groups: GroupSnapshot[];
  selectedGroupId: string | null;
  createGroupEnabled: boolean;
  createGroupName: string;
  hasContactPicker: boolean;
  onSelectGroup: (groupId: string | null) => void;
  onToggleCreateGroup: (enabled: boolean) => void;
  onCreateGroupName: (name: string) => void;
  onAddParticipant: (profile: Person) => void;
  onRemoveParticipant: (id: string) => void;
  onAddGuest: (name: string, phone?: string) => void;
  onRemoveGuest: (id: string) => void;
  onPickContacts: () => Promise<void>;
  onSubmit: () => Promise<boolean>;
  onBack: () => void;
  isEditing?: boolean;
  submitting?: boolean;
  initialSection?: ItemizedSectionKey;
  conflictPanel?: ReactNode;
  conflictBlocked?: boolean;
  pendingSave?: boolean;
  onDiscardRequest?: () => void;
}

export function ItemizedForm({
  me,
  groups,
  selectedGroupId,
  createGroupEnabled,
  createGroupName,
  hasContactPicker,
  onSelectGroup,
  onToggleCreateGroup,
  onCreateGroupName,
  onAddParticipant,
  onRemoveParticipant,
  onAddGuest,
  onRemoveGuest,
  onPickContacts,
  onSubmit,
  onBack,
  isEditing = false,
  submitting = false,
  initialSection = "account",
  conflictPanel,
  conflictBlocked = false,
  pendingSave = false,
  onDiscardRequest,
}: ItemizedFormProps) {
  const store = useItemizedDraft();
  const [section, setSection] = useState<ItemizedSectionKey>(initialSection);
  const [startProgress, setStartProgress] = useState(() =>
    initialStartProgress(useDraftStore.getState().expense?.title ?? ""),
  );
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const inputs = useItemizedInputs(store);

  useBackHandler(true, () => {
    const index = ITEMIZED_SECTIONS.indexOf(section);
    if (expandedId !== null) setExpandedId(null);
    else if (index > 0) setSection(ITEMIZED_SECTIONS[index - 1]);
    else onBack();
  });

  const expense = store.expense;
  const grandTotal = store.getGrandTotal();
  const itemsTotal = itemsTotalCents(store.items);
  const serviceFeeCents = serviceFeeCentsOf(itemsTotal, expense?.serviceFeeBasisPoints ?? 0);
  const fixedFees = expense?.fixedFees ?? 0;
  const people = useBillPeople(me.id, store.participants, store.guests);
  const { hasGuests, otherUserIds, splitPeople } = people;
  const missingCents = unassignedItemCents(store.items, store.splits, new Set(people.peopleIds));
  const payers = usePayerSplit({
    participantIds: people.participantIds,
    totalCents: grandTotal,
    initialPayers: () => useDraftStore.getState().payers,
    fallbackId: me.id,
    actions: store,
  });
  const groupValue = effectiveGroupSelection({ selection: store.groupPick, dmForced: false, otherUserIds, hasGuests });
  const groupsPending = useAppStore((s) => s.bootstrapStatus === "idle" || s.bootstrapStatus === "loading");
  const selectedGroup = groups.find((snapshot) => snapshot.group.id === selectedGroupId) ?? null;
  const totalExtras = [...(serviceFeeCents > 0 ? ["serviço"] : []), ...(fixedFees > 0 ? ["taxas"] : [])];

  return (
    <div className="mx-auto flex min-h-full max-w-lg flex-col pb-[env(safe-area-inset-bottom)] md:max-w-2xl">
      <ScreenHeader
        title={isEditing ? "Editar conta" : "Nova conta"}
        subtitle="Vários itens"
        action={
          <Button variant="ghost" size="icon" aria-label="Fechar" onClick={onBack}>
            <X className="size-5" />
          </Button>
        }
      />
      {conflictPanel}
      <ItemizedWorkspace
        conflictBlocked={conflictBlocked}
        store={store}
        section={section}
        onSectionChange={setSection}
        details={{
          title: expense?.title ?? "",
          onTitleChange: (title) => store.updateExpense({ title }),
          occurredOn: store.occurredOn ?? todayIsoDate(),
          onOccurredOnChange: store.setOccurredOn,
          group: {
            value: selectedGroupId ?? groupValue,
            groups,
            onSelect: onSelectGroup,
            createValue: createGroupName,
            createFallback: people.createGroupFallback,
            onCreateValueChange: onCreateGroupName,
            createGroupEnabled,
            onToggleCreateGroup,
            dmEligible: people.dmEligible,
          },
          note: inviteNote(selectedGroup, people.others, people.labels),
          progress: startProgress,
          onProgressChange: setStartProgress,
          groupsPending,
        }}
        participants={{
          me,
          participants: store.participants,
          guests: store.guests,
          selectedGroupId,
          groups,
          createGroup: { enabled: createGroupEnabled, name: createGroupName },
          onToggleCreateGroup,
          onCreateGroupName,
          onSelectGroup,
          onAddParticipant,
          onRemoveParticipant,
          onAddGuest,
          onRemoveGuest,
          hasContactPicker,
          onPickContacts,
        }}
        payment={{
          ...payerSplitProps(payers, splitPeople),
          summary: splitPeople.map((person) => ({
            ...person,
            consumedCents: store.getParticipantTotal(person.id),
            paidCents: payers.centsById[person.id] ?? 0,
          })),
          totalCents: grandTotal,
          totalNote: totalExtras.length > 0 ? `com ${totalExtras.join(" e ")}` : null,
          hasGuests,
        }}
        amountInputs={inputs.amountInputs}
        invalidAmountIds={inputs.invalidAmountIds}
        serviceFeeInput={inputs.serviceFeeInput}
        serviceFeeCents={serviceFeeCents}
        fixedFees={fixedFees}
        grandTotal={grandTotal}
        partial={missingCents !== null}
        remainingCents={missingCents ?? 0}
        expandedId={expandedId}
        onAmountChange={inputs.changeAmount}
        onServiceFeeChange={inputs.changeServiceFee}
        onToggleItem={(itemId) => setExpandedId((current) => (current === itemId ? null : itemId))}
        onSaveDivision={store.setItemDivision}
        onCloseDivision={() => setExpandedId(null)}
        onAssignSelected={(itemIds, personIds) => {
          store.assignItemsEqually(itemIds, personIds);
          setExpandedId(null);
        }}
        onSubmit={() => void onSubmit()}
        isEditing={isEditing}
        submitting={submitting}
        pendingSave={pendingSave}
        onDiscardRequest={onDiscardRequest}
      />
    </div>
  );
}
